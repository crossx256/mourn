/**
 * Pure helpers for coalescing push arrivals on the device.
 *
 * The backend attaches coalescing metadata to every conversation push (see
 * `mourn.bio/services/pushQueue.js`): `conversationKey` (`link:<id>` /
 * `group:<id>` / `anonymous`), `conversationCount`, `senderLabel`, `anonymous`.
 * This module turns that metadata into:
 *
 *   - a STABLE per-conversation key — the identity any local notification must
 *     carry so Android/iOS REPLACE the conversation's tray entry instead of
 *     stacking a new one per message; and
 *   - a per-arrival key plus a short-lived TTL guard so a push delivered twice
 *     (provider retry, or the same arrival hitting two listeners) does not
 *     double-process or double-post the foreground banner.
 *
 * Everything here is pure/state-free except `createTtlDedupe`, which owns a
 * single Map — so it is unit-tested without a device (tests/pushDedupe.test.ts).
 */

/** How long a delivered arrival is remembered for dedupe purposes (5 minutes). */
export const ARRIVAL_TTL_MS = 5 * 60 * 1000;

/** Identifier fields the backend whitelists into a push payload. */
const ID_FALLBACK_FIELDS = [
  'notificationId',
  'requestId',
  'ticketId',
  'channelId',
  'letterId',
  'blobId',
  'deviceId',
] as const;

function asRecord(data: unknown): Record<string, unknown> {
  return data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
}

/** Read a scalar payload value as a non-empty string. FCM data values arrive as strings. */
function readScalar(data: unknown, key: string): string | null {
  const value = asRecord(data)[key];
  if (typeof value === 'string' && value.length > 0) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

/**
 * Stable per-conversation key for a push payload.
 *
 * Prefers the server's `conversationKey` and falls back to the raw
 * linkId/groupId on payloads that predate coalescing metadata. Returns null for
 * events with no conversation (watcher alerts, link requests, …).
 */
export function notificationKeyFor(data: unknown): string | null {
  const conversationKey = readScalar(data, 'conversationKey');
  if (conversationKey) return conversationKey;
  const linkId = readScalar(data, 'linkId');
  if (linkId) return `link:${linkId}`;
  const groupId = readScalar(data, 'groupId');
  if (groupId) return `group:${groupId}`;
  return null;
}

/**
 * Identity of ONE logical arrival.
 *
 * `messageId` is authoritative when present, so a duplicate delivery of the
 * same message collapses even if the coalesced count changed. Otherwise a
 * conversation's coalesced count stands in (`conversationKey:count`), so two
 * genuinely distinct messages still process while a re-delivery of the same
 * count does not. Non-conversation events fall back to their own event name.
 */
export function arrivalKeyFor(data: unknown): string {
  const event = readScalar(data, 'event') ?? 'UNKNOWN';
  const messageId = readScalar(data, 'messageId');
  if (messageId) return `${event}:${messageId}`;

  const conversationKey = notificationKeyFor(data);
  if (conversationKey) {
    const count = readScalar(data, 'conversationCount') ?? '1';
    return `${event}:${conversationKey}:${count}`;
  }

  for (const field of ID_FALLBACK_FIELDS) {
    const id = readScalar(data, field);
    if (id) return `${event}:${field}:${id}`;
  }
  return event;
}

/** Foreground events that have an in-app presentation (never control frames). */
export const PRESENTABLE_PUSH_EVENTS = new Set([
  'INCOMING_MESSAGE',
  'GROUP_MESSAGE_RECEIVED',
  'WATCHER_ALERT',
  'SUSPICIOUS_ACTIVITY',
  'LOGIN_SUCCESS',
  'ACCOUNT_LOGIN',
  'GROUP_JOIN_REQUEST',
  'GROUP_JOIN_ACCEPTED',
  'DOMAIN_DECISION',
  'LINK_REQUEST',
  'NOTIFICATION',
  'GROUP_INVITE',
  'INVITE_RECEIVED',
]);

export const CONVERSATION_PUSH_EVENTS = new Set([
  'INCOMING_MESSAGE',
  'GROUP_MESSAGE_RECEIVED',
]);

export function pushEventFor(data: unknown): string {
  return readScalar(data, 'event') ?? '';
}

/** Calls and any future call-lifecycle control frames belong to the native call path. */
export function isCallPushEvent(data: unknown): boolean {
  const event = pushEventFor(data);
  return event === 'INCOMING_CALL' || event.startsWith('CALL_');
}

export function isConversationPushEvent(event: string): boolean {
  return CONVERSATION_PUSH_EVENTS.has(event);
}

function conversationIdFromKey(data: unknown, prefix: 'link' | 'group'): string | null {
  const key = readScalar(data, 'conversationKey');
  if (!key || !key.startsWith(`${prefix}:`)) return null;
  const id = key.slice(prefix.length + 1);
  return id.length > 0 ? id : null;
}

/**
 * The single in-app conversation currently open on this device. A push for the
 * open thread is reconcile-only; it must not show a banner or chime.
 */
export function isActiveConversationPush(
  data: unknown,
  context: { activeLinkId?: string | null; activeGroupId?: string | null },
): boolean {
  const event = pushEventFor(data);
  if (event === 'INCOMING_MESSAGE') {
    const linkId = readScalar(data, 'linkId') ?? conversationIdFromKey(data, 'link');
    return Boolean(linkId && context.activeLinkId && linkId === context.activeLinkId);
  }
  if (event === 'GROUP_MESSAGE_RECEIVED') {
    const groupId = readScalar(data, 'groupId') ?? conversationIdFromKey(data, 'group');
    return Boolean(groupId && context.activeGroupId && groupId === context.activeGroupId);
  }
  return false;
}

/**
 * Where a push tap must land. Security/account events get explicit dashboard
 * destinations instead of falling through to the messages list.
 */
export type PushDestination =
  | { kind: 'link'; id: string }
  | { kind: 'group'; id: string }
  | { kind: 'messages' }
  | { kind: 'dashboard'; tab: 'watcher' | 'security' | 'account' | 'app' };

export function pushDestinationFor(data: unknown): PushDestination {
  const event = pushEventFor(data);
  if (event === 'WATCHER_ALERT') return { kind: 'dashboard', tab: 'watcher' };
  if (event === 'SUSPICIOUS_ACTIVITY' || event === 'LOGIN_SUCCESS' || event === 'ACCOUNT_LOGIN') {
    return { kind: 'dashboard', tab: 'security' };
  }
  if (event === 'INCOMING_MESSAGE') {
    const linkId = readScalar(data, 'linkId') ?? conversationIdFromKey(data, 'link');
    return linkId ? { kind: 'link', id: linkId } : { kind: 'messages' };
  }
  if (event === 'GROUP_MESSAGE_RECEIVED' || event === 'GROUP_JOIN_ACCEPTED') {
    const groupId = readScalar(data, 'groupId') ?? conversationIdFromKey(data, 'group');
    return groupId ? { kind: 'group', id: groupId } : { kind: 'messages' };
  }
  // Link requests, invitations, join requests, domain decisions and generic
  // notifications all live under the messaging/notifications surface.
  return { kind: 'messages' };
}

export interface ForegroundPresentationContext {
  /** True only when the app WebView is visible (not backgrounded/killed). */
  visible: boolean;
  /** The pushed conversation is already open on screen. */
  activeConversation: boolean;
  /** Per-conversation mute suppresses banner and sound. */
  muted: boolean;
  /** Settings -> app -> message banners while the app is open. */
  bannerEnabled: boolean;
}

export type ForegroundPresentationMode = 'none' | 'reconcile' | 'banner' | 'delegate';

export interface ForegroundPresentation {
  mode: ForegroundPresentationMode;
  banner: boolean;
  sound: boolean;
}

/**
 * One presentation owner per foreground arrival:
 *   - active conversation: reconcile only (no banner, no sound)
 *   - muted conversation: reconcile only
 *   - hidden/background: none here; the provider notification owns the tray
 *   - direct messages: delegate to Vault's decrypted in-app arrival (banner+sound)
 *   - group messages: generic banner here; GroupStore owns the sound
 *   - other events: one generic banner plus one chime
 * Calls/control frames are never presented by JS.
 */
export function foregroundPresentationFor(
  data: unknown,
  context: ForegroundPresentationContext,
): ForegroundPresentation {
  const none: ForegroundPresentation = { mode: 'none', banner: false, sound: false };
  if (!context.visible) return none;
  if (isCallPushEvent(data)) return none;

  const event = pushEventFor(data);
  if (!PRESENTABLE_PUSH_EVENTS.has(event)) return none;

  if (context.activeConversation || context.muted) {
    return { mode: 'reconcile', banner: false, sound: false };
  }
  if (event === 'INCOMING_MESSAGE') {
    return { mode: 'delegate', banner: false, sound: false };
  }
  if (event === 'GROUP_MESSAGE_RECEIVED') {
    return { mode: 'banner', banner: context.bannerEnabled, sound: false };
  }
  return { mode: 'banner', banner: context.bannerEnabled, sound: true };
}

export interface TtlDedupe {
  /** True when `key` was already seen inside the TTL window; records it otherwise. */
  seen(key: string): boolean;
  /** Forget every recorded key (used on logout / tests). */
  clear(): void;
}

/**
 * Tiny in-memory TTL set. `now` is injectable so tests can advance the clock
 * deterministically instead of sleeping.
 */
export function createTtlDedupe(ttlMs: number, now: () => number = Date.now): TtlDedupe {
  const seenAt = new Map<string, number>();
  return {
    seen(key: string): boolean {
      const current = now();
      for (const [existingKey, timestamp] of seenAt) {
        if (current - timestamp > ttlMs) seenAt.delete(existingKey);
      }
      const previous = seenAt.get(key);
      if (previous !== undefined && current - previous <= ttlMs) return true;
      seenAt.set(key, current);
      return false;
    },
    clear(): void {
      seenAt.clear();
    },
  };
}
