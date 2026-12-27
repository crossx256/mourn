// tests/pushDedupe.test.ts
// Guards the device-side push coalescing helpers in src/services/pushDedupe.ts.
// The failure modes this test exists to prevent: a duplicate FCM delivery
// double-posting a foreground banner or double-running store reconciliation,
// and local notifications that are not keyed per conversation.
//
// Run: bunx vitest run tests/pushDedupe.test.ts

import { describe, it, expect } from 'vitest';
import {
  ARRIVAL_TTL_MS,
  arrivalKeyFor,
  createTtlDedupe,
  foregroundPresentationFor,
  isActiveConversationPush,
  isCallPushEvent,
  notificationKeyFor,
  pushDestinationFor,
} from '../src/services/pushDedupe';

describe('notificationKeyFor (stable per-conversation key)', () => {
  it('prefers the server conversationKey', () => {
    expect(
      notificationKeyFor({ conversationKey: 'link:abc', linkId: 'ignored', groupId: 'ignored' }),
    ).toBe('link:abc');
    expect(notificationKeyFor({ conversationKey: 'group:xyz' })).toBe('group:xyz');
    expect(notificationKeyFor({ conversationKey: 'anonymous' })).toBe('anonymous');
  });

  it('falls back to linkId / groupId on payloads without coalescing metadata', () => {
    expect(notificationKeyFor({ linkId: 'abc' })).toBe('link:abc');
    expect(notificationKeyFor({ groupId: 'xyz' })).toBe('group:xyz');
    // linkId wins when both are somehow present (matches backend conversationKeyFor).
    expect(notificationKeyFor({ linkId: 'abc', groupId: 'xyz' })).toBe('link:abc');
  });

  it('returns null for events with no conversation', () => {
    expect(notificationKeyFor({ event: 'WATCHER_ALERT' })).toBe(null);
    expect(notificationKeyFor({ linkId: '' })).toBe(null);
    expect(notificationKeyFor(null)).toBe(null);
  });
});

describe('arrivalKeyFor (identity of one logical arrival)', () => {
  it('uses messageId as authoritative when present', () => {
    expect(arrivalKeyFor({ event: 'INCOMING_MESSAGE', messageId: 'm1' })).toBe(
      'INCOMING_MESSAGE:m1',
    );
    // Same message, coalesced count advanced => still the same arrival.
    expect(
      arrivalKeyFor({ event: 'INCOMING_MESSAGE', messageId: 'm1', conversationCount: '5' }),
    ).toBe('INCOMING_MESSAGE:m1');
  });

  it('keys conversation pushes by conversationKey + count when there is no messageId', () => {
    expect(
      arrivalKeyFor({ event: 'GROUP_MESSAGE_RECEIVED', conversationKey: 'group:g1', conversationCount: '2' }),
    ).toBe('GROUP_MESSAGE_RECEIVED:group:g1:2');
    // Two distinct messages => distinct counts => distinct arrivals.
    expect(
      arrivalKeyFor({ event: 'GROUP_MESSAGE_RECEIVED', conversationKey: 'group:g1', conversationCount: '3' }),
    ).not.toBe(
      arrivalKeyFor({ event: 'GROUP_MESSAGE_RECEIVED', conversationKey: 'group:g1', conversationCount: '2' }),
    );
  });

  it('defaults the count to 1 and derives a conversation key from raw linkId/groupId', () => {
    expect(arrivalKeyFor({ event: 'INCOMING_MESSAGE', linkId: 'l1' })).toBe(
      'INCOMING_MESSAGE:link:l1:1',
    );
  });

  it('falls back to a whitelisted id then the bare event name', () => {
    expect(arrivalKeyFor({ event: 'LINK_REQUEST', requestId: 'r1' })).toBe(
      'LINK_REQUEST:requestId:r1',
    );
    expect(arrivalKeyFor({ event: 'WATCHER_ALERT' })).toBe('WATCHER_ALERT');
    expect(arrivalKeyFor({})).toBe('UNKNOWN');
  });
});

describe('foreground presentation matrix', () => {
  const base = { visible: true, activeConversation: false, muted: false, bannerEnabled: true };

  it('treats active and muted conversations as reconcile-only, never banner/sound', () => {
    for (const ctx of [
      { ...base, activeConversation: true },
      { ...base, muted: true },
    ]) {
      const decision = foregroundPresentationFor({ event: 'GROUP_MESSAGE_RECEIVED', groupId: 'g1' }, ctx);
      expect(decision).toEqual({ mode: 'reconcile', banner: false, sound: false });
    }
  });

  it('delegates direct messages to the decrypted Vault arrival path', () => {
    expect(foregroundPresentationFor({ event: 'INCOMING_MESSAGE', linkId: 'l1' }, base)).toEqual({
      mode: 'delegate',
      banner: false,
      sound: false,
    });
  });

  it('gives non-active group messages one banner and lets GroupStore own the sound', () => {
    expect(foregroundPresentationFor({ event: 'GROUP_MESSAGE_RECEIVED', groupId: 'g1' }, base)).toEqual({
      mode: 'banner',
      banner: true,
      sound: false,
    });
  });

  it('announces non-conversation events once with banner+sound and respects settings', () => {
    expect(foregroundPresentationFor({ event: 'WATCHER_ALERT' }, base)).toEqual({
      mode: 'banner',
      banner: true,
      sound: true,
    });
    expect(foregroundPresentationFor({ event: 'WATCHER_ALERT' }, { ...base, bannerEnabled: false })).toEqual({
      mode: 'banner',
      banner: false,
      sound: true,
    });
  });

  it('does nothing while hidden, for calls, or for control frames', () => {
    expect(foregroundPresentationFor({ event: 'WATCHER_ALERT' }, { ...base, visible: false }).mode).toBe('none');
    expect(foregroundPresentationFor({ event: 'INCOMING_CALL', callId: 'c1' }, base).mode).toBe('none');
    expect(isCallPushEvent({ event: 'INCOMING_CALL' })).toBe(true);
    expect(foregroundPresentationFor({ event: 'GROUP_MLS_WELCOME' }, base).mode).toBe('none');
  });

  it('detects the active conversation from raw ids or conversationKey', () => {
    expect(isActiveConversationPush(
      { event: 'INCOMING_MESSAGE', conversationKey: 'link:l1' },
      { activeLinkId: 'l1', activeGroupId: null },
    )).toBe(true);
    expect(isActiveConversationPush(
      { event: 'GROUP_MESSAGE_RECEIVED', groupId: 'g1' },
      { activeLinkId: 'l1', activeGroupId: 'g1' },
    )).toBe(true);
    expect(isActiveConversationPush(
      { event: 'INCOMING_MESSAGE', linkId: 'l2' },
      { activeLinkId: 'l1', activeGroupId: null },
    )).toBe(false);
  });
});

describe('pushDestinationFor (explicit tap destinations)', () => {
  it('routes security/account events to explicit dashboard tabs', () => {
    expect(pushDestinationFor({ event: 'WATCHER_ALERT' })).toEqual({ kind: 'dashboard', tab: 'watcher' });
    expect(pushDestinationFor({ event: 'SUSPICIOUS_ACTIVITY' })).toEqual({ kind: 'dashboard', tab: 'security' });
    expect(pushDestinationFor({ event: 'LOGIN_SUCCESS' })).toEqual({ kind: 'dashboard', tab: 'security' });
    expect(pushDestinationFor({ event: 'ACCOUNT_LOGIN' })).toEqual({ kind: 'dashboard', tab: 'security' });
  });

  it('routes conversations to their link/group and falls back to messages', () => {
    expect(pushDestinationFor({ event: 'INCOMING_MESSAGE', linkId: 'l1' })).toEqual({ kind: 'link', id: 'l1' });
    expect(pushDestinationFor({ event: 'INCOMING_MESSAGE', conversationKey: 'link:l2' })).toEqual({ kind: 'link', id: 'l2' });
    expect(pushDestinationFor({ event: 'GROUP_MESSAGE_RECEIVED', groupId: 'g1' })).toEqual({ kind: 'group', id: 'g1' });
    expect(pushDestinationFor({ event: 'LINK_REQUEST', linkId: 'pending-link' })).toEqual({ kind: 'messages' });
    expect(pushDestinationFor({ event: 'GROUP_INVITE', groupId: 'g-invite' })).toEqual({ kind: 'messages' });
    expect(pushDestinationFor({ event: 'UNKNOWN_EVENT' })).toEqual({ kind: 'messages' });
  });
});

describe('createTtlDedupe', () => {
  it('reports the first sighting as new and the second as duplicate', () => {
    const dedupe = createTtlDedupe(ARRIVAL_TTL_MS);
    expect(dedupe.seen('k')).toBe(false);
    expect(dedupe.seen('k')).toBe(true);
    expect(dedupe.seen('other')).toBe(false);
  });

  it('expires keys after the TTL window', () => {
    let now = 1_000;
    const dedupe = createTtlDedupe(5 * 60 * 1000, () => now);
    expect(dedupe.seen('k')).toBe(false);
    now += 5 * 60 * 1000; // exactly at the boundary => still a duplicate
    expect(dedupe.seen('k')).toBe(true);
    now += 1; // one ms past => new again
    expect(dedupe.seen('k')).toBe(false);
  });

  it('clears every recorded key', () => {
    const dedupe = createTtlDedupe(ARRIVAL_TTL_MS);
    expect(dedupe.seen('k')).toBe(false);
    dedupe.clear();
    expect(dedupe.seen('k')).toBe(false);
  });

  it('bounds growth by pruning stale keys', () => {
    let now = 0;
    const dedupe = createTtlDedupe(100, () => now);
    for (let i = 0; i < 10; i++) dedupe.seen(`k${i}`);
    now = 1_000; // all stale
    expect(dedupe.seen('fresh')).toBe(false); // triggers the prune pass
    // Nothing stale is reported as a duplicate any more.
    now = 1_001;
    expect(dedupe.seen('k0')).toBe(false);
  });
});
