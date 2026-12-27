import type { Router } from 'vue-router';
import type { PluginListenerHandle } from '@capacitor/core';
import type { PushNotificationsPlugin } from '@capacitor/push-notifications';
import type { useAuthStore as UseAuthStore } from 'src/stores/auth';
import type { useVaultStore as UseVaultStore } from 'src/stores/vault';
import type { useGroupStore as UseGroupStore } from 'src/stores/groupStore';
import type { useNotificationsStore as UseNotificationsStore } from 'src/stores/notifications';
import type { useLinksStore as UseLinksStore } from 'src/stores/links';
import type { useAppSettingsStore as UseAppSettingsStore } from 'src/stores/appSettings';
import { showArrivalBanner } from 'src/composables/useArrivalBanner';
import { api } from 'boot/axios';
import { getSecureStorage } from 'src/services/nativeSecureStorage';
import { isMobileAuthRuntime } from 'src/services/mobileAuth';
import { mobilePlatform } from 'src/utils/platform';
import { playNotificationSound } from 'src/utils/notificationSound';
import {
  ARRIVAL_TTL_MS,
  arrivalKeyFor,
  createTtlDedupe,
  foregroundPresentationFor,
  isActiveConversationPush,
  isCallPushEvent,
  pushDestinationFor,
  pushEventFor,
} from 'src/services/pushDedupe';

const PUSH_TOKEN_SLOT = 'mobile:push-token';
const PUSH_TOKEN_ENDPOINT = '/api/v1/auth/mobile/push-token';
const RECENT_TOKEN_POST_TTL_MS = 60_000;
const PENDING_TAP_TTL_MS = 2 * 60 * 1000;
const MAX_PENDING_TAPS = 10;

type BackendPlatform = 'ANDROID' | 'IOS';

interface PushScope {
  userId: string;
  deviceId: string;
  generation: number;
  platform: BackendPlatform | null;
}

interface StoredTokenRecord {
  v?: number;
  token: string;
  userId?: string;
  deviceId?: string;
  platform?: string;
}

interface PendingActionTap {
  data: Record<string, string>;
  scopeKey: string | null;
  queuedAt: number;
}

let initialized = false;
let initPromise: Promise<void> | null = null;
let activeRouter: Router | null = null;
let listenerHandles: PluginListenerHandle[] = [];
let registrationTask: { key: string; promise: Promise<void> } | null = null;
let activeScopeKey: string | null = null;
let pendingNativeToken: string | null = null;
let latestTokenEpoch = 0;
let lastTokenPost: { key: string; at: number } | null = null;
let pendingTaps: PendingActionTap[] = [];
let flushTapsPromise: Promise<void> | null = null;
const inFlightTokenPosts = new Map<string, Promise<void>>();

// Share one in-flight module load per dependency. Besides avoiding duplicate
// work, concurrent dynamic imports of the same store can race in test/embedded
// loaders and load the real store (pulling Vue) instead of its configured mock.
let authModulePromise: Promise<{ useAuthStore: typeof UseAuthStore }> | null = null;
let vaultModulePromise: Promise<{ useVaultStore: typeof UseVaultStore }> | null = null;
let groupModulePromise: Promise<{ useGroupStore: typeof UseGroupStore }> | null = null;
let notificationsModulePromise: Promise<{ useNotificationsStore: typeof UseNotificationsStore }> | null = null;
let linksModulePromise: Promise<{ useLinksStore: typeof UseLinksStore }> | null = null;
let appSettingsModulePromise: Promise<{ useAppSettingsStore: typeof UseAppSettingsStore }> | null = null;
let pushPluginModulePromise: Promise<{ PushNotifications: PushNotificationsPlugin }> | null = null;

function loadAuthModule() { return (authModulePromise ??= import('src/stores/auth')); }
function loadVaultModule() { return (vaultModulePromise ??= import('src/stores/vault')); }
function loadGroupModule() { return (groupModulePromise ??= import('src/stores/groupStore')); }
function loadNotificationsModule() { return (notificationsModulePromise ??= import('src/stores/notifications')); }
function loadLinksModule() { return (linksModulePromise ??= import('src/stores/links')); }
function loadAppSettingsModule() { return (appSettingsModulePromise ??= import('src/stores/appSettings')); }
function loadPushPluginModule() { return (pushPluginModulePromise ??= import('@capacitor/push-notifications')); }

// FCM/APNs can deliver the same payload more than once (provider retry, or the
// arrival reaching both the foreground and action listeners). Remember what we
// have already reconciled/announced for a few minutes so a duplicate does not
// re-run the heavy store reconciliation or post a second banner/sound. The keys
// derive from the server's coalescing metadata (messageId / conversationKey+count)
// and the dedupe is cleared whenever the account/device generation changes.
const reconciledArrivals = createTtlDedupe(ARRIVAL_TTL_MS);
const announcedArrivals = createTtlDedupe(ARRIVAL_TTL_MS);

function metadata(data: unknown): Record<string, string> {
  if (!data || typeof data !== 'object') return {};
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    if (typeof value === 'string' && value.length <= 256) result[key] = value;
  }
  return result;
}

function isSuiteInvite(event: string | undefined): boolean {
  return event === 'GROUP_INVITE' || event === 'INVITE_RECEIVED';
}

function backendPlatform(): BackendPlatform | null {
  const platform = mobilePlatform();
  if (platform === 'android') return 'ANDROID';
  if (platform === 'ios') return 'IOS';
  return null;
}

function scopeKeyFor(scope: PushScope | null): string | null {
  if (!scope) return null;
  return `${scope.userId}|${scope.deviceId}|${scope.generation}|${scope.platform ?? ''}`;
}

async function readAuthScope(): Promise<PushScope | null> {
  const authStore = (await loadAuthModule()).useAuthStore();
  if (!authStore.isLoggedIn) return null;
  const vaultStore = (await loadVaultModule()).useVaultStore();
  // `authenticated` is only a defensive fallback for partially hydrated test /
  // boot stores; real sessions always carry a user id or username.
  const userId = authStore.user?.id ?? authStore.user?.username ?? 'authenticated';
  const deviceId = vaultStore.deviceId ?? '';
  const generation = Number.isFinite(authStore.authOperationGeneration)
    ? authStore.authOperationGeneration
    : 0;
  return {
    userId: String(userId),
    deviceId: String(deviceId),
    generation,
    platform: backendPlatform(),
  };
}

async function isScopeCurrent(scope: PushScope): Promise<boolean> {
  if (!isMobileAuthRuntime()) return false;
  const authStore = (await loadAuthModule()).useAuthStore();
  if (!authStore.isLoggedIn) return false;
  const userId = String(authStore.user?.id ?? authStore.user?.username ?? 'authenticated');
  if (userId !== scope.userId) return false;
  const generation = Number.isFinite(authStore.authOperationGeneration)
    ? authStore.authOperationGeneration
    : 0;
  if (generation !== scope.generation) return false;
  const vaultStore = (await loadVaultModule()).useVaultStore();
  if (String(vaultStore.deviceId ?? '') !== scope.deviceId) return false;
  return true;
}

function syncActiveScope(scope: PushScope | null): string | null {
  const key = scopeKeyFor(scope);
  if (key !== activeScopeKey) {
    reconciledArrivals.clear();
    announcedArrivals.clear();
    // Taps queued while unauthenticated (cold-start notification launch) may be
    // adopted by the first authenticated scope; taps tied to a previous
    // account/device generation are dropped rather than replayed cross-account.
    pendingTaps = pendingTaps.filter((tap) =>
      tap.scopeKey === null ? scope !== null : tap.scopeKey === key,
    );
    activeScopeKey = key;
  }
  return key;
}

function parseStoredTokenRecord(raw: string | null): StoredTokenRecord | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredTokenRecord>;
    if (parsed && typeof parsed.token === 'string' && parsed.token) {
      return {
        v: 1,
        token: parsed.token,
        userId: typeof parsed.userId === 'string' ? parsed.userId : undefined,
        deviceId: typeof parsed.deviceId === 'string' ? parsed.deviceId : undefined,
        platform: typeof parsed.platform === 'string' ? parsed.platform : undefined,
      };
    }
  } catch {
    // Legacy (pre-scoping) builds stored the bare FCM/APNs token string.
  }
  return raw.length > 0 ? { token: raw } : null;
}

async function readStoredTokenForScope(scope: PushScope): Promise<string | null> {
  const storage = getSecureStorage();
  if (!storage || typeof storage.get !== 'function') return null;
  let raw: string | null = null;
  try {
    raw = await storage.get(PUSH_TOKEN_SLOT);
  } catch {
    return null;
  }
  const record = parseStoredTokenRecord(raw);
  if (!record) return null;
  if (
    record.userId !== undefined ||
    record.deviceId !== undefined ||
    record.platform !== undefined
  ) {
    const platformMismatch = Boolean(record.platform && record.platform !== scope.platform);
    if (
      record.userId !== scope.userId ||
      (record.deviceId ?? '') !== scope.deviceId ||
      platformMismatch
    ) {
      // Scoped token belongs to a previous account/device generation. Never
      // send it under the current session; drop it from local storage.
      await removeStoredToken(storage);
      return null;
    }
  }
  return record.token;
}

async function removeStoredToken(storageArg?: ReturnType<typeof getSecureStorage>): Promise<void> {
  const storage = storageArg ?? getSecureStorage();
  if (!storage || typeof storage.remove !== 'function') return;
  try {
    await storage.remove(PUSH_TOKEN_SLOT);
  } catch {
    // Best effort; the token can never be used without its scoped record.
  }
}

async function writeStoredToken(scope: PushScope, token: string): Promise<void> {
  const storage = getSecureStorage();
  if (!storage) throw new Error('Mobile secure storage is unavailable');
  if (typeof storage.set !== 'function') throw new Error('Mobile secure storage is unavailable');
  const platform = scope.platform ?? backendPlatform();
  if (!platform) return;
  const record: StoredTokenRecord = {
    v: 1,
    token,
    userId: scope.userId,
    deviceId: scope.deviceId,
    platform,
  };
  await storage.set(PUSH_TOKEN_SLOT, JSON.stringify(record));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function httpStatus(error: unknown): number | undefined {
  return (error as { response?: { status?: number } })?.response?.status;
}

async function registerTokenWithBackend(token: string, scope: PushScope): Promise<void> {
  if (!token) return;
  const platform = scope.platform ?? backendPlatform();
  if (!platform || !scope.deviceId) return;
  if (!await isScopeCurrent(scope)) return;

  const key = `${scopeKeyFor(scope)}|${token}`;
  const existing = inFlightTokenPosts.get(key);
  if (existing) return existing;

  const task = (async () => {
    const recent = lastTokenPost;
    if (recent && recent.key === key && Date.now() - recent.at < RECENT_TOKEN_POST_TTL_MS) return;

    // A cold start can reach registration BEFORE the server knows this device is
    // bound: the vault device registration completes a moment later, and until it
    // does the endpoint answers 403. Retry transient statuses briefly, but abort
    // immediately when the account/device generation moved under us.
    const maxAttempts = 4;
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (!await isScopeCurrent(scope)) return;
      try {
        await api.post(PUSH_TOKEN_ENDPOINT, { token, platform });
        if (!await isScopeCurrent(scope)) return;
        lastTokenPost = { key, at: Date.now() };
        return;
      } catch (error) {
        lastError = error;
        if (!await isScopeCurrent(scope)) return;
        const status = httpStatus(error);
        const transient =
          status === 403 || status === 429 || status === 503 || (status !== undefined && status >= 500);
        if (!transient || attempt === maxAttempts) throw error;
        await sleep(1500 * attempt);
        if (!await isScopeCurrent(scope)) return;
      }
    }
    throw lastError;
  })().finally(() => {
    if (inFlightTokenPosts.get(key) === task) inFlightTokenPosts.delete(key);
  });
  inFlightTokenPosts.set(key, task);
  return task;
}

async function handleRegistrationToken(token: string): Promise<void> {
  if (!token) return;
  const epoch = ++latestTokenEpoch;
  pendingNativeToken = token;
  const scope = await readAuthScope();
  if (!scope || !scope.deviceId || !scope.platform) return; // wait for login/device binding
  if (!await isScopeCurrent(scope)) return;
  syncActiveScope(scope);
  await writeStoredToken(scope, token);
  pendingNativeToken = null;
  try {
    await registerTokenWithBackend(token, scope);
  } catch (error) {
    if (!await isScopeCurrent(scope)) return;
    if (httpStatus(error) === 400) await removeStoredToken();
    throw error;
  }
  // If another rotation arrived while the previous POST was in flight, make
  // sure the newest token is the one that ends up stored on the server.
  if (epoch !== latestTokenEpoch && pendingNativeToken && pendingNativeToken !== token) {
    if (!await isScopeCurrent(scope)) return;
    const latest = pendingNativeToken;
    await writeStoredToken(scope, latest);
    pendingNativeToken = null;
    await registerTokenWithBackend(latest, scope);
  }
}

/** Generic, content-free copy by event — the fallback used when no actor is known.
 *  Mirrors services/fcmProvider.js GENERIC_BODY_BY_EVENT. */
const GENERIC_BODY_BY_EVENT: Record<string, string> = {
  INCOMING_MESSAGE: 'You have a new message.',
  GROUP_MESSAGE_RECEIVED: 'You have a new message.',
  WATCHER_ALERT: 'A security event needs your attention.',
  SUSPICIOUS_ACTIVITY: 'A security event needs your attention.',
  LOGIN_SUCCESS: 'There was a new login to your account.',
  ACCOUNT_LOGIN: 'There was a new login to your account.',
  GROUP_JOIN_REQUEST: 'You have a new Suite request.',
  GROUP_JOIN_ACCEPTED: 'Your Suite request was accepted.',
  // Recognised-domain (link verification) decision. Mirrors services/fcmProvider.js.
  DOMAIN_DECISION: 'A link you asked us to verify was reviewed.',
  LINK_REQUEST: 'Someone wants to establish a link with you.',
  NOTIFICATION: 'You have a new notification.',
  // A Suite invitation arrives as `INVITE_RECEIVED`; with no entry it fell through
  // to "You have a new message." for every invitation.
  GROUP_INVITE: 'You have a new Suite invitation.',
  INVITE_RECEIVED: 'You have a new Suite invitation.',
};

/** Events whose banner names the actor when the server supplied a senderLabel.
 *  Mirrors services/fcmProvider.js EVENT_BODY_WITH_LABEL so the in-app banner and
 *  the tray entry read identically (e.g. "Suite invitation from ana"). Both the
 *  new `GROUP_INVITE` event name and the older `INVITE_RECEIVED` frame type are
 *  mapped so this is correct whether or not the backend has been redeployed. */
const EVENT_BODY_WITH_LABEL: Record<string, (label: string) => string> = {
  LINK_REQUEST: (label) => `Link request from ${label}`,
  GROUP_INVITE: (label) => `Suite invitation from ${label}`,
  INVITE_RECEIVED: (label) => `Suite invitation from ${label}`,
  GROUP_JOIN_REQUEST: (label) => `Suite request from ${label}`,
  GROUP_JOIN_ACCEPTED: (label) => `You were accepted into a Suite by ${label}`,
};

function genericNotificationBody(data: unknown): string {
  const meta = metadata(data);
  const event = meta.event ?? '';
  const label = typeof meta.senderLabel === 'string' ? meta.senderLabel.trim() : '';
  const namedBody = label ? EVENT_BODY_WITH_LABEL[event] : undefined;
  if (namedBody) return namedBody(label);
  return GENERIC_BODY_BY_EVENT[event] ?? 'You have a new message.';
}

async function isActiveConversation(meta: Record<string, string>): Promise<boolean> {
  const routeName = activeRouter?.currentRoute?.value?.name;
  if (routeName && routeName !== 'chains') return false;
  let activeLinkId: string | null = null;
  let activeGroupId: string | null = null;
  try {
    const vaultStore = (await loadVaultModule()).useVaultStore();
    activeLinkId = vaultStore.activeLinkId ?? null;
  } catch {
    /* store unavailable — treat as not active */
  }
  if (pushEventFor(meta) === 'GROUP_MESSAGE_RECEIVED') {
    try {
      const groupStore = (await loadGroupModule()).useGroupStore();
      activeGroupId = groupStore.activeGroupId ?? null;
    } catch {
      /* store unavailable — treat as not active */
    }
  }
  return isActiveConversationPush(meta, { activeLinkId, activeGroupId });
}

async function isConversationMuted(meta: Record<string, string>): Promise<boolean> {
  if (pushEventFor(meta) !== 'INCOMING_MESSAGE') return false;
  const linkId = meta.linkId || (meta.conversationKey?.startsWith('link:') ? meta.conversationKey.slice(5) : '');
  if (!linkId) return false;
  try {
    const vaultStore = (await loadVaultModule()).useVaultStore();
    if (typeof vaultStore.isChatMuted === 'function') {
      return (await vaultStore.isChatMuted(linkId)) === true;
    }
    if (typeof vaultStore.loadChatSettings === 'function') {
      const settings = await vaultStore.loadChatSettings(linkId);
      return settings?.muted === true;
    }
  } catch {
    /* A settings failure must not turn a muted chat loud. */
  }
  return false;
}

async function inAppBannerEnabled(): Promise<boolean> {
  try {
    const settings = (await loadAppSettingsModule()).useAppSettingsStore();
    settings.hydrate();
    return settings.inAppMessageBanner !== false;
  } catch (error) {
    console.warn('[Push] Could not read the in-app banner setting; showing it anyway', error);
    return true;
  }
}

/**
 * Foreground arrival presentation.
 *
 * There is exactly one presentation owner per state:
 *   - active conversation -> reconcile only (no banner, no chime)
 *   - other foreground conversation -> one in-app banner/sound respecting mute
 *   - background/process gone -> no JS display; the server-provided OS
 *     notification (stable per-conversation tag/collapse key) owns the tray.
 * Direct-message banners/sound come from Vault after decryption (so the banner
 * carries the real message text and mute is honoured); mobilePush only
 * reconciles for DMs. Group messages get one generic banner here and their
 * sound comes from GroupStore. Non-conversation events get one umbrella-free
 * copy banner and one chime. Calls are handled exclusively by the native call
 * path, never here.
 */
async function showForegroundArrivalBanner(data: unknown): Promise<void> {
  if (!isMobileAuthRuntime()) return;
  if (typeof document === 'undefined' || document.visibilityState !== 'visible') return;
  if (isCallPushEvent(data)) return;

  const meta = metadata(data);
  const event = meta.event ?? '';
  if (!Object.hasOwn(GENERIC_BODY_BY_EVENT, event)) return;

  const scope = await readAuthScope();
  if (!scope) return;
  if (!await isScopeCurrent(scope)) return;
  syncActiveScope(scope);

  const activeConversation = await isActiveConversation(meta);
  const muted = await isConversationMuted(meta);
  const bannerEnabled = await inAppBannerEnabled();
  const presentation = foregroundPresentationFor(data, {
    visible: true,
    activeConversation,
    muted,
    bannerEnabled,
  });
  if (presentation.mode !== 'banner' && presentation.mode !== 'delegate') return;
  if (presentation.mode === 'delegate') return; // Vault owns the decrypted DM banner/sound

  const arrivalKey = arrivalKeyFor(data);
  if (announcedArrivals.seen(arrivalKey)) return;

  // Duplicate display guard is separate from tap navigation: an identical
  // arrival shows one banner/sound, while an explicit OS tap still routes.
  if (presentation.banner) {
    const destination = pushDestinationFor(meta);
    showArrivalBanner({
      id: arrivalKey,
      event,
      title: meta.senderLabel || 'Mourn',
      body: genericNotificationBody(data),
      linkId: destination.kind === 'link' ? destination.id : null,
      groupId: destination.kind === 'group' ? destination.id : null,
    });
  }
  if (presentation.sound) {
    void playNotificationSound().catch(() => {
      // Audio not available or autoplay blocked — banner still landed.
    });
  }
}

async function processPush(
  data: unknown,
  navigate: boolean,
): Promise<'handled' | 'not-ready' | 'ignored'> {
  if (!isMobileAuthRuntime()) return 'ignored';
  if (isCallPushEvent(data)) return 'ignored';

  const authStore = (await loadAuthModule()).useAuthStore();
  if (!authStore.isLoggedIn) {
    try {
      const restored =
        (typeof authStore.checkSession === 'function' && (await authStore.checkSession())) ||
        (typeof authStore.autoLogin === 'function' && (await authStore.autoLogin()));
      if (!restored) return 'not-ready';
    } catch {
      return 'not-ready';
    }
  }

  const vaultStore = (await loadVaultModule()).useVaultStore();
  // Do NOT re-run a full vault init on every push/tap. `initialize()` is a no-op
  // once established; gating on the flag removes redundant work.
  if (!vaultStore.isInitialized && typeof vaultStore.initialize === 'function') {
    try {
      await vaultStore.initialize();
    } catch {
      /* reconciliation below can still try pending fetch */
    }
  }
  if (!authStore.isLoggedIn) return 'not-ready';
  const scope = await readAuthScope();
  if (!scope) return 'not-ready';
  syncActiveScope(scope);

  // Duplicate-delivery guard. Skip re-processing an arrival we have already
  // reconciled within the TTL window so a double delivery cannot storm
  // fetchPendingMessages / fetchNotifications / fetchLinks twice. An explicit
  // user tap (navigate) is never suppressed, so its deep link always lands.
  const duplicateArrival = reconciledArrivals.seen(arrivalKeyFor(data));
  if (duplicateArrival && !navigate) return 'handled';

  const pushMetadata = metadata(data);
  if (isSuiteInvite(pushMetadata.event)) {
    const groupStore = (await loadGroupModule()).useGroupStore();
    if (typeof groupStore.fetchMyInvites === 'function') {
      await groupStore.fetchMyInvites().catch(() => {});
    }
    // An invite is not membership; don't try to open the Suite as a chat.
    if (navigate && activeRouter) {
      try {
        await activeRouter.push({ name: 'chains' });
      } catch {
        /* route may be unavailable */
      }
    }
    return 'handled';
  }

  if (typeof vaultStore.fetchPendingMessages === 'function') {
    await vaultStore.fetchPendingMessages({ forceRetry: true }).catch(() => {});
  }

  // A push is authoritative "something changed", so reconcile the stores the UI
  // renders from. Foreground push presentation owns the single announcement, so
  // this notification fetch must not ring a second time.
  try {
    const notificationsStore = (await loadNotificationsModule()).useNotificationsStore();
    if (typeof notificationsStore.fetchNotifications === 'function') {
      await notificationsStore.fetchNotifications({ silent: true }).catch(() => {});
    }
  } catch {
    /* notifications store unavailable */
  }
  try {
    const linksStore = (await loadLinksModule()).useLinksStore();
    if (typeof linksStore.fetchLinks === 'function') {
      await linksStore.fetchLinks({ silent: true }).catch(() => {});
    }
  } catch {
    /* links store unavailable */
  }

  if (!navigate) return 'handled';
  if (!activeRouter) return 'not-ready';

  const router = activeRouter;
  const landOnMessages = async () => {
    try {
      await router.push({ name: 'chains' });
    } catch {
      /* route may be unavailable — nothing else to do */
    }
  };

  const destination = pushDestinationFor(pushMetadata);
  if (destination.kind === 'dashboard') {
    try {
      await router.push({ path: '/dashboard', query: { tab: destination.tab } });
    } catch {
      await landOnMessages();
    }
    return 'handled';
  }
  if (destination.kind === 'messages') {
    await landOnMessages();
    return 'handled';
  }

  if (destination.kind === 'link') {
    const linkId = destination.id;
    try {
      const linksStore = (await loadLinksModule()).useLinksStore();
      if (typeof linksStore.fetchLinks === 'function') {
        await linksStore.fetchLinks({ silent: true }).catch(() => {});
      }
      const link = linksStore.links?.find((candidate) => candidate.id === linkId);
      if (
        !link ||
        ['SEVERED', 'DECLINED', 'REJECTED', 'CANCELLED'].includes(String(link.status))
      ) {
        await landOnMessages();
        return 'handled';
      }
    } catch {
      await landOnMessages();
      return 'handled';
    }
    if (!await isScopeCurrent(scope)) return 'not-ready';
    if (typeof vaultStore.setActiveLink === 'function') {
      vaultStore.setActiveLink(linkId);
    } else {
      vaultStore.activeLinkId = linkId;
    }
    await landOnMessages();
    return 'handled';
  }

  if (destination.kind === 'group') {
    const groupId = destination.id;
    let group: { isLeft?: boolean } | undefined;
    try {
      const groupStore = (await loadGroupModule()).useGroupStore();
      const groups = groupStore.groups;
      group = groups && typeof groups.get === 'function' ? groups.get(groupId) : undefined;
      if (!group && typeof groupStore.fetchGroups === 'function') {
        await groupStore.fetchGroups().catch(() => {});
        group = groups && typeof groups.get === 'function' ? groups.get(groupId) : undefined;
      }
      if (!group || group.isLeft) {
        await landOnMessages();
        return 'handled';
      }
      if (!await isScopeCurrent(scope)) return 'not-ready';
      if (typeof groupStore.setActiveGroup === 'function') {
        groupStore.setActiveGroup(groupId);
      } else {
        groupStore.activeGroupId = groupId;
      }
    } catch {
      await landOnMessages();
      return 'handled';
    }
    await landOnMessages();
    return 'handled';
  }

  await landOnMessages();
  return 'handled';
}

function queuePendingTap(data: unknown): void {
  if (!isMobileAuthRuntime()) return;
  const safe = metadata(data);
  if (Object.keys(safe).length === 0) return;
  pendingTaps.push({ data: safe, scopeKey: activeScopeKey, queuedAt: Date.now() });
  if (pendingTaps.length > MAX_PENDING_TAPS) {
    pendingTaps.splice(0, pendingTaps.length - MAX_PENDING_TAPS);
  }
}

async function handleActionTap(data: unknown): Promise<void> {
  if (!isMobileAuthRuntime()) return;
  if (isCallPushEvent(data)) return;
  const scope = await readAuthScope();
  if (!scope || !activeRouter) {
    queuePendingTap(data);
    return;
  }
  syncActiveScope(scope);
  const result = await processPush(data, true);
  if (result === 'not-ready') queuePendingTap(data);
}

/**
 * Replay queued notification taps once auth, device binding and router are
 * ready. Never replays a tap queued for another account/device generation and
 * drops entries older than the short tap TTL.
 */
export async function flushPendingPushTaps(): Promise<void> {
  if (!isMobileAuthRuntime()) return;
  if (flushTapsPromise) return flushTapsPromise;
  flushTapsPromise = (async () => {
    if (!activeRouter) return;
    const scope = await readAuthScope();
    if (!scope || !activeRouter) return;
    const key = syncActiveScope(scope);
    const now = Date.now();
    const due: PendingActionTap[] = [];
    pendingTaps = pendingTaps.filter((tap) => {
      if (now - tap.queuedAt > PENDING_TAP_TTL_MS) return false;
      if (tap.scopeKey === null || tap.scopeKey === key) {
        due.push(tap);
        return false;
      }
      return false;
    });
    for (const tap of due) {
      if (!await isScopeCurrent(scope)) {
        // Keep the remaining taps only if their scope is still the new current
        // scope; otherwise they would cross an account boundary.
        break;
      }
      await processPush(tap.data, true).catch((error) => {
        console.warn('[Push] Queued notification tap failed', error);
      });
    }
  })().finally(() => {
    flushTapsPromise = null;
  });
  return flushTapsPromise;
}

/**
 * Android notification channel id. Must stay in sync with
 * `com.google.firebase.messaging.default_notification_channel_id` in
 * src-capacitor/android/app/src/main/AndroidManifest.xml, the native channel
 * bootstrap in MainActivity, and the `android.notification.channel_id` the
 * backend sends. Existing channel IDs/preferences are preserved; no migration
 * is needed.
 */
const ANDROID_CHANNEL_ID = 'mourn_default';

export async function initializeMobilePush(router: Router): Promise<void> {
  if (!isMobileAuthRuntime()) return;
  activeRouter = router;
  // JavaScript listeners are not sufficient for killed-app delivery, and Android
  // force-stop disables FCM delivery entirely until the user launches the app
  // again. Do not promise delivery while force-stopped.
  if (initialized) {
    void flushPendingPushTaps();
    return;
  }
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const { PushNotifications } = await loadPushPluginModule();

    // Android 8+ requires an explicit channel; without it notifications land in an
    // auto-generated "Miscellaneous" channel the user cannot tune. Re-creating an
    // existing channel is a no-op. iOS (and Android < 8) have no channels at all,
    // so a failure here is not fatal. visibility 0 = PRIVATE (kept off the lock
    // screen) to match this app's privacy posture — set to 1 for PUBLIC.
    try {
      await PushNotifications.createChannel({
        id: ANDROID_CHANNEL_ID,
        name: 'Mourn',
        description: 'Messages, security alerts and account activity',
        importance: 4,
        visibility: 0,
      });
    } catch (error) {
      console.warn('[Push] Channel setup skipped', error);
    }

    const handles: PluginListenerHandle[] = [];
    const addListener = async (event: string, callback: (value: never) => void) => {
      const handle = await PushNotifications.addListener(event as never, callback as never);
      if (handle && typeof handle.remove === 'function') handles.push(handle);
    };

    try {
      await addListener('registration', (registration: { value: string }) => {
        void handleRegistrationToken(registration.value).catch((error) => {
          console.warn('[Push] Failed to register rotated token', error);
        });
      });
      await addListener('registrationError', (error: unknown) => {
        console.warn('[Push] Native registration failed', error);
      });
      await addListener('pushNotificationReceived', (notification: { data: unknown }) => {
        // Metadata-only reconciliation: never display provider-controlled title/body.
        void processPush(notification.data, false).catch((error) => {
          console.warn('[Push] Foreground reconciliation failed', error);
        });
        void showForegroundArrivalBanner(notification.data).catch((error) => {
          console.warn('[Push] Foreground arrival banner failed', error);
        });
      });
      await addListener('pushNotificationActionPerformed', (action: { notification: { data: unknown } }) => {
        void handleActionTap(action.notification.data).catch((error) => {
          console.warn('[Push] Notification action reconciliation failed', error);
        });
      });
      listenerHandles = handles;
      initialized = true;
    } catch (error) {
      // Partial listener setup failure: remove every handle that did land so a
      // retry does not register duplicate listeners.
      for (const handle of handles.splice(0)) {
        try {
          await handle.remove();
        } catch {
          /* best effort cleanup */
        }
      }
      throw error;
    }
  })().finally(() => {
    initPromise = null;
  });

  await initPromise;
  if (initialized) void flushPendingPushTaps();
}

/** Remove every registered push listener (used on teardown / tests). */
export async function teardownMobilePush(): Promise<void> {
  if (initPromise) {
    await initPromise.catch(() => {});
  }
  const handles = listenerHandles.splice(0);
  for (const handle of handles) {
    try {
      await handle.remove();
    } catch {
      /* best effort cleanup */
    }
  }
  initialized = false;
  resetMobilePushState();
}

/**
 * Clear all in-memory push state tied to the previous account/device generation.
 * Queued taps, display/reconcile dedupe keys and pending pre-login tokens are
 * discarded so nothing can replay into a different account.
 */
export function resetMobilePushState(): void {
  reconciledArrivals.clear();
  announcedArrivals.clear();
  pendingTaps = [];
  pendingNativeToken = null;
  activeScopeKey = null;
  lastTokenPost = null;
  latestTokenEpoch += 1;
}

/** Remove the stored token record if it belongs to the current scope. */
async function revokeStoredTokenForScope(scope: PushScope, token: string): Promise<void> {
  const platform = scope.platform ?? backendPlatform();
  try {
    if (platform) {
      await api.delete(PUSH_TOKEN_ENDPOINT, {
        data: { token, platform },
        withCredentials: false,
      });
    }
  } catch (error) {
    console.warn('[Push] Token revocation failed; clearing local access', error);
  } finally {
    await removeStoredToken();
    try {
      const { PushNotifications } = await loadPushPluginModule();
      if (typeof PushNotifications.unregister === 'function') await PushNotifications.unregister();
      if (typeof PushNotifications.removeAllDeliveredNotifications === 'function') {
        await PushNotifications.removeAllDeliveredNotifications();
      }
    } catch {
      /* native plugin unavailable or missing Google services */
    }
  }
}

export async function syncMobilePushRegistration(): Promise<void> {
  if (!isMobileAuthRuntime()) return;
  const scope = await readAuthScope();
  if (!scope || !scope.deviceId || !scope.platform) return;
  const key = syncActiveScope(scope);
  if (!key) return;
  if (registrationTask && registrationTask.key === key) return registrationTask.promise;

  const promise = (async () => {
    const { PushNotifications } = await loadPushPluginModule();
    let permission: { receive?: string };
    try {
      permission = await PushNotifications.checkPermissions();
    } catch (error) {
      console.warn('[Push] Permission check failed', error);
      return;
    }
    if (permission.receive === 'prompt' || permission.receive === 'prompt-with-rationale') {
      try {
        permission = await PushNotifications.requestPermissions();
      } catch (error) {
        console.warn('[Push] Permission request failed', error);
        return;
      }
    }
    if (!await isScopeCurrent(scope)) return;
    if (permission.receive !== 'granted') {
      // Android 13+ / iOS denied (including later revocation in system
      // settings): remove any stale server token instead of leaving the
      // device subscribed to pushes it cannot display. A later grant re-checks
      // permissions on resume and registers normally.
      if (permission.receive === 'denied') {
        try {
          const stored = await readStoredTokenForScope(scope);
          if (stored) await revokeStoredTokenForScope(scope, stored);
        } catch (error) {
          console.warn('[Push] Failed to clear token for denied permission', error);
        }
      }
      return;
    }

    // A genuinely rotated/rejected cached token must not block native refresh.
    let storedToken: string | null = null;
    try {
      storedToken = await readStoredTokenForScope(scope);
    } catch {
      storedToken = null;
    }
    if (storedToken) {
      try {
        await registerTokenWithBackend(storedToken, scope);
      } catch (error) {
        console.warn('[Push] Cached token registration failed', error);
        if (httpStatus(error) === 400) await removeStoredToken();
      }
    }

    if (!await isScopeCurrent(scope)) return;
    // A token obtained before login/device binding was held only in memory;
    // register it now before asking Firebase for the current token.
    const heldToken = pendingNativeToken;
    if (heldToken && heldToken !== storedToken) {
      try {
        await writeStoredToken(scope, heldToken);
        pendingNativeToken = null;
        await registerTokenWithBackend(heldToken, scope);
      } catch (error) {
        console.warn('[Push] Pending token registration failed', error);
      }
    } else if (heldToken && heldToken === storedToken) {
      pendingNativeToken = null;
    }

    if (!await isScopeCurrent(scope)) return;
    try {
      // Always ask the provider for its current token so rotation is observed
      // even after an earlier cached-token rejection.
      await PushNotifications.register();
    } catch (error) {
      // Missing Google Play services / unavailable provider must degrade to
      // "push unavailable", never crash the boot or loop retries.
      console.warn('[Push] Native registration failed', error);
    }
  })().finally(() => {
    if (registrationTask?.promise === promise) registrationTask = null;
  });

  registrationTask = { key, promise };
  return promise;
}

export async function onMobileDeviceRegistered(): Promise<void> {
  await syncMobilePushRegistration();
}

/**
 * Logout / account-boundary cleanup: removes every local/display artifact of
 * the previous account's pushes. Server-side revocation (authenticated DELETE)
 * is performed by `unregisterMobilePushToken` during logout; for an invalidated
 * session we still delete the native Firebase token so the server's stale row
 * becomes unregistered instead of delivering another account's alerts.
 */
export async function resetMobilePushForAccountChange(): Promise<void> {
  resetMobilePushState();
  const storage = getSecureStorage();
  if (!storage || typeof storage.get !== 'function') return;
  let raw: string | null = null;
  try {
    raw = await storage.get(PUSH_TOKEN_SLOT);
  } catch {
    raw = null;
  }
  if (!raw) return;
  await removeStoredToken(storage);
  try {
    const { PushNotifications } = await loadPushPluginModule();
    if (typeof PushNotifications.unregister === 'function') await PushNotifications.unregister();
    if (typeof PushNotifications.removeAllDeliveredNotifications === 'function') {
      await PushNotifications.removeAllDeliveredNotifications();
    }
  } catch {
    /* native plugin unavailable or missing Google services */
  }
}

function hexBytes(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Remove the OS tray entry for a conversation that has been read elsewhere
 * (desktop read-sync or notifications surface). The backend uses the same
 * sha256(conversationKey) tag format; a failure leaves the tray entry to the
 * user's swipe/normal Android lifecycle and never throws into a read path.
 */
export async function clearDeliveredPushForConversation(conversationKey: string): Promise<void> {
  if (!isMobileAuthRuntime() || !conversationKey) return;
  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return;
    const digest = await subtle.digest('SHA-256', new TextEncoder().encode(conversationKey));
    const tag = `mrn-${hexBytes(digest).slice(0, 32)}`;
    const { PushNotifications } = await loadPushPluginModule();
    if (
      typeof PushNotifications.getDeliveredNotifications !== 'function' ||
      typeof PushNotifications.removeDeliveredNotifications !== 'function'
    ) return;
    const delivered = await PushNotifications.getDeliveredNotifications();
    const matches = (delivered?.notifications ?? []).filter((item) => item.tag === tag);
    if (matches.length > 0) {
      await PushNotifications.removeDeliveredNotifications({ notifications: matches });
    }
  } catch {
    /* best effort; the background notification remains user-dismissable */
  }
}

export async function unregisterMobilePushToken(): Promise<void> {
  if (!isMobileAuthRuntime()) return;
  const storage = getSecureStorage();
  let record: StoredTokenRecord | null = null;
  try {
    const raw = await storage?.get?.(PUSH_TOKEN_SLOT);
    record = parseStoredTokenRecord(raw ?? null);
  } catch {
    record = null;
  }
  const platform =
    (record?.platform === 'ANDROID' || record?.platform === 'IOS'
      ? (record.platform as BackendPlatform)
      : null) ?? backendPlatform();

  let deletionError: unknown = null;
  if (record?.token && platform) {
    try {
      await api.delete(PUSH_TOKEN_ENDPOINT, {
        data: { token: record.token, platform },
        withCredentials: false,
      });
    } catch (error) {
      deletionError = error;
    }
  }

  // Always clear local state and delete the provider token even when offline:
  // that makes the server's push row UNREGISTERED on its next send, so a
  // logged-out device cannot keep receiving the previous account's alerts.
  resetMobilePushState();
  await removeStoredToken(storage);
  try {
    const { PushNotifications } = await loadPushPluginModule();
    if (typeof PushNotifications.unregister === 'function') await PushNotifications.unregister();
    if (typeof PushNotifications.removeAllDeliveredNotifications === 'function') {
      await PushNotifications.removeAllDeliveredNotifications();
    }
  } catch (error) {
    console.warn('[Push] Native push teardown failed', error);
  }

  if (deletionError) throw deletionError;
}
