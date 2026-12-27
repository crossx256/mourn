import { beforeEach, expect, test, vi } from 'vitest';
import type { Router } from 'vue-router';

const mocks = vi.hoisted(() => {
  const listeners = new Map<string, (value: any) => void>();
  const storage = new Map<string, string>();
  const state = {
    loggedIn: true,
    user: { id: 'alice', username: 'alice' } as { id?: string; username?: string } | null,
    generation: 0,
    vaultInitialized: true,
    deviceId: 'device-1' as string | null,
    activeLinkId: null as string | null,
    activeGroupId: null as string | null,
    bannerEnabled: true,
    mutedLinks: new Set<string>(),
    links: [] as Array<{ id: string; status?: string }>,
    groups: new Map<string, { id: string; isLeft?: boolean }>(),
    storageAvailable: true,
    permissions: 'granted' as string,
    requestResult: 'granted' as string,
  };

  const defaultAddListener = async (event: string, callback: (value: any) => void) => {
    listeners.set(event, callback);
    return {
      remove: async () => {
        if (listeners.get(event) === callback) listeners.delete(event);
      },
    };
  };

  const setup = {
    listeners,
    storage,
    state,
    banner: vi.fn(),
    sound: vi.fn(async () => {}),
    post: vi.fn(async () => {}),
    del: vi.fn(async () => {}),
    register: vi.fn(async () => {}),
    unregister: vi.fn(async () => {}),
    removeAllDelivered: vi.fn(async () => {}),
    getDelivered: vi.fn(async () => ({ notifications: [] as Array<{ id: string; tag?: string }> })),
    removeDelivered: vi.fn(async () => {}),
    createChannel: vi.fn(async () => {}),
    checkPermissions: vi.fn(async () => ({ receive: state.permissions })),
    requestPermissions: vi.fn(async () => ({ receive: state.requestResult })),
    addListener: vi.fn(defaultAddListener),
    defaultAddListener,
    checkSession: vi.fn(async () => false),
    autoLogin: vi.fn(async () => false),
    initialize: vi.fn(async () => {}),
    fetchPendingMessages: vi.fn(async () => {}),
    fetchNotifications: vi.fn(async () => {}),
    fetchLinks: vi.fn(async () => {}),
    fetchGroups: vi.fn(async () => {}),
    fetchInvites: vi.fn(async () => {}),
    setActiveLink: vi.fn((id: string | null) => { state.activeLinkId = id; }),
    setActiveGroup: vi.fn((id: string | null) => { state.activeGroupId = id; }),
  };
  return setup;
});

vi.mock('@capacitor/push-notifications', () => ({
  PushNotifications: {
    createChannel: (...args: unknown[]) => mocks.createChannel(...args),
    addListener: (...args: [string, (value: any) => void]) => mocks.addListener(...args),
    checkPermissions: () => mocks.checkPermissions(),
    requestPermissions: () => mocks.requestPermissions(),
    register: () => mocks.register(),
    unregister: () => mocks.unregister(),
    removeAllDeliveredNotifications: () => mocks.removeAllDelivered(),
    getDeliveredNotifications: () => mocks.getDelivered(),
    removeDeliveredNotifications: (...args: unknown[]) => mocks.removeDelivered(...args),
  },
}));
vi.mock('boot/axios', () => ({
  api: {
    post: (...args: unknown[]) => mocks.post(...args),
    delete: (...args: unknown[]) => mocks.del(...args),
  },
}));
vi.mock('src/services/nativeSecureStorage', () => ({
  getSecureStorage: () => (mocks.state.storageAvailable ? {
    get: async (key: string) => mocks.storage.get(key) ?? null,
    set: async (key: string, value: string) => { mocks.storage.set(key, value); },
    remove: async (key: string) => { mocks.storage.delete(key); },
    keys: async () => [...mocks.storage.keys()],
  } : null),
}));
vi.mock('src/services/mobileAuth', () => ({ isMobileAuthRuntime: () => true }));
vi.mock('src/utils/platform', () => ({ mobilePlatform: () => 'android' }));
vi.mock('src/composables/useArrivalBanner', () => ({ showArrivalBanner: mocks.banner }));
vi.mock('src/utils/notificationSound', () => ({ playNotificationSound: mocks.sound }));
vi.mock('src/stores/auth', () => ({
  useAuthStore: () => ({
    get isLoggedIn() { return mocks.state.loggedIn; },
    get user() { return mocks.state.user; },
    get authOperationGeneration() { return mocks.state.generation; },
    checkSession: () => mocks.checkSession(),
    autoLogin: () => mocks.autoLogin(),
  }),
}));
vi.mock('src/stores/vault', () => ({
  useVaultStore: () => ({
    get isInitialized() { return mocks.state.vaultInitialized; },
    get deviceId() { return mocks.state.deviceId; },
    get activeLinkId() { return mocks.state.activeLinkId; },
    set activeLinkId(value: string | null) { mocks.state.activeLinkId = value; },
    get appFocused() { return true; },
    initialize: () => mocks.initialize(),
    fetchPendingMessages: (...args: unknown[]) => mocks.fetchPendingMessages(...args),
    setActiveLink: (id: string | null) => mocks.setActiveLink(id),
    isChatMuted: async (id: string) => mocks.state.mutedLinks.has(id),
  }),
}));
vi.mock('src/stores/notifications', () => ({
  useNotificationsStore: () => ({
    fetchNotifications: (...args: unknown[]) => mocks.fetchNotifications(...args),
  }),
}));
vi.mock('src/stores/links', () => ({
  useLinksStore: () => ({
    get links() { return mocks.state.links; },
    fetchLinks: (...args: unknown[]) => mocks.fetchLinks(...args),
  }),
}));
vi.mock('src/stores/groupStore', () => ({
  useGroupStore: () => ({
    groups: mocks.state.groups,
    get activeGroupId() { return mocks.state.activeGroupId; },
    fetchMyInvites: () => mocks.fetchInvites(),
    fetchGroups: () => mocks.fetchGroups(),
    setActiveGroup: (id: string | null) => mocks.setActiveGroup(id),
  }),
}));
vi.mock('src/stores/appSettings', () => ({
  useAppSettingsStore: () => ({
    hydrate() {},
    get inAppMessageBanner() { return mocks.state.bannerEnabled; },
  }),
}));

function resetState() {
  mocks.listeners.clear();
  mocks.storage.clear();
  mocks.state.loggedIn = true;
  mocks.state.user = { id: 'alice', username: 'alice' };
  mocks.state.generation = 0;
  mocks.state.vaultInitialized = true;
  mocks.state.deviceId = 'device-1';
  mocks.state.activeLinkId = null;
  mocks.state.activeGroupId = null;
  mocks.state.bannerEnabled = true;
  mocks.state.mutedLinks.clear();
  mocks.state.links = [];
  mocks.state.groups.clear();
  mocks.state.storageAvailable = true;
  mocks.state.permissions = 'granted';
  mocks.state.requestResult = 'granted';
  mocks.addListener.mockReset();
  mocks.addListener.mockImplementation(mocks.defaultAddListener);
}

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  resetState();
  vi.stubGlobal('document', { visibilityState: 'visible' });
});

function makeRouter(): { router: Router; push: ReturnType<typeof vi.fn> } {
  const push = vi.fn(async () => {});
  const router = {
    push,
    currentRoute: { value: { name: 'chains' } },
  } as unknown as Router;
  return { router, push };
}

async function settle(): Promise<void> {
  await vi.dynamicImportSettled();
  await new Promise((resolve) => setTimeout(resolve, 10));
}

async function receive(data: unknown) {
  const { initializeMobilePush } = await import('../src/services/mobilePush');
  const { router } = makeRouter();
  await initializeMobilePush(router);
  const listener = mocks.listeners.get('pushNotificationReceived');
  expect(listener).toBeDefined();
  listener?.({ data });
}

async function tap(data: unknown) {
  const { initializeMobilePush } = await import('../src/services/mobilePush');
  const { router, push } = makeRouter();
  await initializeMobilePush(router);
  const listener = mocks.listeners.get('pushNotificationActionPerformed');
  expect(listener).toBeDefined();
  listener?.({ notification: { data } });
  return { push, router };
}

function scopedToken(token = 'token-1', userId = 'alice', deviceId = 'device-1') {
  return JSON.stringify({ v: 1, token, userId, deviceId, platform: 'ANDROID' });
}

test('a cached token rejected by the backend does not block native token refresh', async () => {
  mocks.storage.set('mobile:push-token', 'old-token');
  mocks.post.mockRejectedValueOnce({ response: { status: 400 } });
  const { syncMobilePushRegistration } = await import('../src/services/mobilePush');
  await syncMobilePushRegistration().catch(() => {});
  expect(mocks.register).toHaveBeenCalledOnce();
});

test('link request with a link ID still shows a foreground banner', async () => {
  await receive({ event: 'LINK_REQUEST', linkId: 'link-1', notificationId: 'notice-1', senderLabel: 'ana' });
  await vi.waitFor(() => expect(mocks.banner).toHaveBeenCalledWith(expect.objectContaining({ body: 'Link request from ana' })));
});

test('a Suite invitation refreshes the inbox even without a realtime frame', async () => {
  await receive({ event: 'GROUP_INVITE', groupId: 'suite-1', inviteId: 'invite-1' });
  await vi.waitFor(() => expect(mocks.fetchInvites).toHaveBeenCalledOnce());
});

test('a legacy Suite control push does not show a generic foreground banner', async () => {
  await receive({ event: 'GROUP_MLS_WELCOME', groupId: 'suite-1' });
  await settle();
  expect(mocks.banner).not.toHaveBeenCalled();
});

test('listener setup is single-flight and cleans up after a partial failure before retry', async () => {
  const removeFirst = vi.fn(async () => {});
  mocks.addListener
    .mockImplementationOnce(async () => ({ remove: removeFirst }))
    .mockRejectedValueOnce(new Error('second listener failed'));

  const { initializeMobilePush } = await import('../src/services/mobilePush');
  const { router } = makeRouter();
  await expect(initializeMobilePush(router)).rejects.toThrow('second listener failed');
  expect(removeFirst).toHaveBeenCalledOnce();
  expect(mocks.listeners.size).toBe(0);

  // A retry succeeds and registers each listener exactly once.
  await initializeMobilePush(router);
  expect(mocks.addListener).toHaveBeenCalledTimes(6);
  expect([...mocks.listeners.keys()].sort()).toEqual([
    'pushNotificationActionPerformed',
    'pushNotificationReceived',
    'registration',
    'registrationError',
  ]);
});

test('concurrent initialization shares one listener setup', async () => {
  const { initializeMobilePush } = await import('../src/services/mobilePush');
  const { router } = makeRouter();
  await Promise.all([
    initializeMobilePush(router),
    initializeMobilePush(router),
    initializeMobilePush(router),
  ]);
  expect(mocks.addListener).toHaveBeenCalledTimes(4);
});

test('duplicate foreground arrivals show one banner but an explicit tap still navigates', async () => {
  const data = { event: 'LINK_REQUEST', linkId: 'link-1', notificationId: 'notice-1', senderLabel: 'ana' };
  await receive(data);
  mocks.listeners.get('pushNotificationReceived')?.({ data });
  await settle();
  expect(mocks.banner).toHaveBeenCalledTimes(1);

  const { push } = await tap(data);
  await vi.waitFor(() => expect(push).toHaveBeenCalledWith({ name: 'chains' }));
});

test('display dedupe is scoped to the account/device generation', async () => {
  const data = { event: 'LINK_REQUEST', linkId: 'link-1', notificationId: 'notice-2', senderLabel: 'ana' };
  await initializeAndReceive(data);
  mocks.state.generation += 1;
  mocks.listeners.get('pushNotificationReceived')?.({ data });
  await settle();
  expect(mocks.banner).toHaveBeenCalledTimes(2);
});

async function initializeAndReceive(data: unknown) {
  const { initializeMobilePush } = await import('../src/services/mobilePush');
  await initializeMobilePush(makeRouter().router);
  mocks.listeners.get('pushNotificationReceived')?.({ data });
  await vi.waitFor(() => expect(mocks.banner).toHaveBeenCalledTimes(1));
}

test('an active conversation push reconciles without a banner or sound; another group banners once', async () => {
  mocks.state.activeGroupId = 'group-1';
  await receive({ event: 'GROUP_MESSAGE_RECEIVED', groupId: 'group-1', conversationKey: 'group:group-1', conversationCount: '1' });
  await settle();
  expect(mocks.fetchPendingMessages).toHaveBeenCalled();
  expect(mocks.banner).not.toHaveBeenCalled();
  expect(mocks.sound).not.toHaveBeenCalled();

  mocks.state.activeGroupId = null;
  mocks.listeners.get('pushNotificationReceived')?.({
    data: { event: 'GROUP_MESSAGE_RECEIVED', groupId: 'group-2', conversationKey: 'group:group-2', conversationCount: '1' },
  });
  await vi.waitFor(() => expect(mocks.banner).toHaveBeenCalledTimes(1));
  expect(mocks.banner).toHaveBeenCalledWith(expect.objectContaining({
    groupId: 'group-2',
    body: 'You have a new message.',
  }));
});

test('background delivery does not show a JS banner or play a JS sound', async () => {
  vi.stubGlobal('document', { visibilityState: 'hidden' });
  await receive({ event: 'WATCHER_ALERT', notificationId: 'n-bg' });
  await settle();
  expect(mocks.banner).not.toHaveBeenCalled();
  expect(mocks.sound).not.toHaveBeenCalled();
});

test('in-app banner setting off suppresses the banner but still allows one sound for non-conversation events', async () => {
  mocks.state.bannerEnabled = false;
  await receive({ event: 'WATCHER_ALERT', notificationId: 'n-alert' });
  await vi.waitFor(() => expect(mocks.sound).toHaveBeenCalledTimes(1));
  expect(mocks.banner).not.toHaveBeenCalled();
});

test('incoming calls are never presented by JS', async () => {
  await receive({ event: 'INCOMING_CALL', callId: 'call-1', linkId: 'link-1' });
  await settle();
  expect(mocks.banner).not.toHaveBeenCalled();
  expect(mocks.sound).not.toHaveBeenCalled();
  expect(mocks.fetchPendingMessages).not.toHaveBeenCalled();
});

test('security and account taps land on explicit dashboard destinations', async () => {
  let { push } = await tap({ event: 'WATCHER_ALERT', notificationId: 'n-watch' });
  await vi.waitFor(() => expect(push).toHaveBeenCalledWith({ path: '/dashboard', query: { tab: 'watcher' } }));

  ({ push } = await tap({ event: 'LOGIN_SUCCESS', notificationId: 'n-login' }));
  await vi.waitFor(() => expect(push).toHaveBeenCalledWith({ path: '/dashboard', query: { tab: 'security' } }));
});

test('stale/deleted conversations fall back to messages, valid links and groups open after membership check', async () => {
  mocks.state.links = [];
  let { push } = await tap({ event: 'INCOMING_MESSAGE', linkId: 'gone-link', messageId: 'm1' });
  await vi.waitFor(() => expect(push).toHaveBeenCalledWith({ name: 'chains' }));
  expect(mocks.setActiveLink).not.toHaveBeenCalled();

  mocks.state.links = [{ id: 'link-1', status: 'ESTABLISHED' }];
  ({ push } = await tap({ event: 'INCOMING_MESSAGE', linkId: 'link-1', messageId: 'm2' }));
  await vi.waitFor(() => expect(mocks.setActiveLink).toHaveBeenCalledWith('link-1'));
  expect(push).toHaveBeenCalledWith({ name: 'chains' });

  mocks.state.groups.set('group-left', { id: 'group-left', isLeft: true });
  ({ push } = await tap({ event: 'GROUP_MESSAGE_RECEIVED', groupId: 'group-left', messageId: 'm3' }));
  await vi.waitFor(() => expect(push).toHaveBeenCalledWith({ name: 'chains' }));
  expect(mocks.setActiveGroup).not.toHaveBeenCalled();

  mocks.state.groups.set('group-1', { id: 'group-1' });
  ({ push } = await tap({ event: 'GROUP_MESSAGE_RECEIVED', groupId: 'group-1', messageId: 'm4' }));
  await vi.waitFor(() => expect(mocks.setActiveGroup).toHaveBeenCalledWith('group-1'));
});

test('a tap received before auth is ready is queued and replayed once auth and router are available', async () => {
  mocks.state.loggedIn = false;
  const { initializeMobilePush, flushPendingPushTaps } = await import('../src/services/mobilePush');
  const { router, push } = makeRouter();
  await initializeMobilePush(router);
  mocks.listeners.get('pushNotificationActionPerformed')?.({
    notification: { data: { event: 'WATCHER_ALERT', notificationId: 'n-queued' } },
  });
  await settle();
  expect(push).not.toHaveBeenCalled();

  // Still logged out: flushing must not navigate.
  await flushPendingPushTaps();
  expect(push).not.toHaveBeenCalled();

  mocks.state.loggedIn = true;
  mocks.state.generation += 1;
  await flushPendingPushTaps();
  await vi.waitFor(() => expect(push).toHaveBeenCalledWith({ path: '/dashboard', query: { tab: 'watcher' } }));
});

test('account boundary reset drops queued taps so they cannot replay into the next account', async () => {
  mocks.state.loggedIn = false;
  const { initializeMobilePush, resetMobilePushState, flushPendingPushTaps } = await import('../src/services/mobilePush');
  const { router, push } = makeRouter();
  await initializeMobilePush(router);
  mocks.listeners.get('pushNotificationActionPerformed')?.({
    notification: { data: { event: 'SUSPICIOUS_ACTIVITY', notificationId: 'n-old' } },
  });
  await settle();
  resetMobilePushState();
  mocks.state.loggedIn = true;
  mocks.state.user = { id: 'bob', username: 'bob' };
  await flushPendingPushTaps();
  await settle();
  expect(push).not.toHaveBeenCalled();
});

test('token registration is account/device scoped and ignores a token from another account', async () => {
  mocks.storage.set('mobile:push-token', scopedToken('alice-token', 'alice', 'device-1'));
  mocks.state.user = { id: 'bob', username: 'bob' };
  const { syncMobilePushRegistration } = await import('../src/services/mobilePush');
  await syncMobilePushRegistration();
  expect(mocks.post).not.toHaveBeenCalled();
  expect(mocks.storage.has('mobile:push-token')).toBe(false);
  expect(mocks.register).toHaveBeenCalledOnce();
});

test('registration token rotation stores a scoped record and posts the new token', async () => {
  const { initializeMobilePush } = await import('../src/services/mobilePush');
  await initializeMobilePush(makeRouter().router);
  const registration = mocks.listeners.get('registration');
  expect(registration).toBeDefined();
  registration?.({ value: 'token-alpha' });
  await vi.waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/v1/auth/mobile/push-token', {
    token: 'token-alpha',
    platform: 'ANDROID',
  }));
  expect(JSON.parse(mocks.storage.get('mobile:push-token') || '{}')).toMatchObject({
    token: 'token-alpha',
    userId: 'alice',
    deviceId: 'device-1',
    platform: 'ANDROID',
  });

  mocks.post.mockClear();
  mocks.state.generation += 1;
  registration?.({ value: 'token-beta' });
  await vi.waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/v1/auth/mobile/push-token', {
    token: 'token-beta',
    platform: 'ANDROID',
  }));
  expect(JSON.parse(mocks.storage.get('mobile:push-token') || '{}').token).toBe('token-beta');
});

test('denied notification permission revokes a stale token; a later settings grant registers again', async () => {
  mocks.storage.set('mobile:push-token', scopedToken('stale-token'));
  mocks.state.permissions = 'denied';
  const { syncMobilePushRegistration } = await import('../src/services/mobilePush');
  await syncMobilePushRegistration();
  expect(mocks.del).toHaveBeenCalledWith('/api/v1/auth/mobile/push-token', {
    data: { token: 'stale-token', platform: 'ANDROID' },
    withCredentials: false,
  });
  expect(mocks.storage.has('mobile:push-token')).toBe(false);
  expect(mocks.unregister).toHaveBeenCalledOnce();
  expect(mocks.register).not.toHaveBeenCalled();

  mocks.state.permissions = 'granted';
  await syncMobilePushRegistration();
  expect(mocks.register).toHaveBeenCalledOnce();
});

test('missing Google services / native registration rejection degrades without throwing', async () => {
  mocks.register.mockRejectedValueOnce(new Error('Google Play services missing'));
  const { syncMobilePushRegistration } = await import('../src/services/mobilePush');
  await expect(syncMobilePushRegistration()).resolves.toBeUndefined();
  expect(mocks.register).toHaveBeenCalledOnce();
});

test('offline logout still clears local state and deletes the native provider token', async () => {
  mocks.storage.set('mobile:push-token', scopedToken('logout-token'));
  mocks.del.mockRejectedValueOnce(new Error('offline'));
  const { unregisterMobilePushToken } = await import('../src/services/mobilePush');
  await expect(unregisterMobilePushToken()).rejects.toThrow('offline');
  expect(mocks.storage.has('mobile:push-token')).toBe(false);
  expect(mocks.unregister).toHaveBeenCalledOnce();
  expect(mocks.removeAllDelivered).toHaveBeenCalledOnce();
});

test('account boundary cleanup removes stored token and delivered notifications for an invalidated session', async () => {
  mocks.storage.set('mobile:push-token', scopedToken('invalid-token'));
  const { resetMobilePushForAccountChange } = await import('../src/services/mobilePush');
  await resetMobilePushForAccountChange();
  expect(mocks.storage.has('mobile:push-token')).toBe(false);
  expect(mocks.unregister).toHaveBeenCalledOnce();
  expect(mocks.removeAllDelivered).toHaveBeenCalledOnce();
});

test('read-elsewhere clears only the matching conversation OS notification tag', async () => {
  const { createHash } = await import('node:crypto');
  const tag = `mrn-${createHash('sha256').update('link:link-1').digest('hex').slice(0, 32)}`;
  const match = { id: '1', tag };
  const other = { id: '2', tag: 'mrn-other' };
  mocks.getDelivered.mockResolvedValueOnce({ notifications: [match, other] });
  const { clearDeliveredPushForConversation } = await import('../src/services/mobilePush');
  await clearDeliveredPushForConversation('link:link-1');
  expect(mocks.removeDelivered).toHaveBeenCalledWith({ notifications: [match] });
});
