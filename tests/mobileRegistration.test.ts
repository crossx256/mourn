// tests/mobileRegistration.test.ts
// R — Android registration before login: session handoff, authenticated email
// verification, activation App Links, and discoverable invite entry.
// Run: bunx vitest run tests/mobileRegistration.test.ts

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  mobile: true,
  slots: new Map<string, string>(),
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  preGet: vi.fn(),
  prePost: vi.fn(),
  refresh: vi.fn(),
  teardown: vi.fn(),
  vaultInit: vi.fn(),
  accountSave: vi.fn(),
  notify: vi.fn(),
  plugin: null as
    | {
        getPendingToken: () => Promise<{ token?: string; invalid?: boolean }>;
        addListener: (event: string, listener: () => void) => Promise<{ remove: () => void }>;
      }
    | null,
  listeners: new Map<string, () => void>(),
}));

vi.mock('../src/services/nativeSecureStorage', () => ({
  getSecureStorage: () => ({
    get: async (key: string) => f.slots.get(key) ?? null,
    set: async (key: string, value: string) => {
      f.slots.set(key, value);
    },
    remove: async (key: string) => {
      f.slots.delete(key);
    },
    keys: async () => [...f.slots.keys()],
  }),
  mobileSlotName: (key: string) => key,
  MOBILE_KEY_PREFIX: 'mourn.',
}));

vi.mock('../src/utils/platform', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  isMobileBuild: true,
  isCapacitorRuntime: () => f.mobile,
  isNativeBuild: true,
  isNativeShellActive: () => f.mobile,
  mobilePlatform: () => (f.mobile ? 'android' : 'other'),
}));

vi.mock('boot/axios', () => ({
  api: { get: f.apiGet, post: f.apiPost },
  mobilePreAuthApi: { get: f.preGet, post: f.prePost },
  refreshMobileSession: f.refresh,
}));

vi.mock('../src/services/clientFingerprint', () => ({
  collectClientFingerprint: async () => null,
  hashClientFingerprint: async () => null,
}));

vi.mock('../src/composables/useSecureStore', () => ({
  useSecureStore: () => ({
    getCredentials: async () => null,
    listCredentials: async () => [],
    saveCredentials: async () => undefined,
    removeCredentials: async () => undefined,
  }),
}));

vi.mock('../src/stores/vault', () => ({
  useVaultStore: () => ({
    isInitialized: false,
    initialize: f.vaultInit,
    clearVaultState: f.teardown,
  }),
}));

vi.mock('../src/stores/accounts', () => ({
  useAccountsStore: () => ({ saveAccount: f.accountSave }),
}));

vi.mock('../src/utils/accountLifecycle', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  teardownPrivateStores: f.teardown,
}));

vi.mock('quasar', () => ({ Notify: { create: f.notify } }));

vi.mock('@capacitor/core', () => ({
  registerPlugin: () => f.plugin,
}));

async function loadServices() {
  vi.resetModules();
  setActivePinia(createPinia());
  const mobileAuth = await import('../src/services/mobileAuth');
  const auth = await import('../src/stores/auth');
  const links = await import('../src/services/mobileActivationLinks');
  return { ...mobileAuth, ...auth, ...links };
}

const TOKEN = 'ab'.repeat(32);
const jsonHeaders = { 'content-type': 'application/json' };

beforeEach(() => {
  f.slots.clear();
  f.mobile = true;
  f.plugin = null;
  f.listeners.clear();
  vi.clearAllMocks();
  f.teardown.mockResolvedValue({ success: true });
  f.vaultInit.mockResolvedValue(undefined);
  f.accountSave.mockResolvedValue(undefined);
  vi.stubGlobal('localStorage', { setItem: vi.fn(), removeItem: vi.fn() });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('mobile registration session handoff', () => {
  it('exchanges the new account for a mobile bearer session even when verification is required', async () => {
    const svc = await loadServices();
    f.preGet.mockResolvedValue({ headers: jsonHeaders, data: { success: true, csrfToken: 'pre-csrf' } });
    f.prePost.mockResolvedValue({
      headers: jsonHeaders,
      data: {
        success: true,
        data: { verificationRequired: true, user: { id: 'u1', username: 'newuser' } },
      },
    });
    f.apiPost.mockResolvedValue({
      headers: jsonHeaders,
      data: {
        success: true,
        token: 'mobile-token',
        csrfToken: 'mobile-csrf',
        tokenExpiresIn: 3600,
        data: { user: { id: 'u1', username: 'newuser' } },
      },
    });

    const auth = svc.useAuthStore();
    const result = await auth.register(
      {
        username: 'newuser',
        referralCode: 'invite-code',
        email: 'new@example.com',
        password: 'a-strong-passphrase',
        confirmPassword: 'a-strong-passphrase',
      },
      null,
      'captcha-token',
    );

    expect(result).toMatchObject({
      success: true,
      verificationRequired: true,
      sessionEstablished: true,
    });
    expect(f.prePost).toHaveBeenCalledWith(
      '/api/v1/auth/register',
      expect.objectContaining({ username: 'newuser', email: 'new@example.com' }),
      expect.any(Object),
    );
    expect(f.apiPost).toHaveBeenCalledWith(
      '/api/v1/auth/mobile/login',
      expect.objectContaining({ username: 'newuser', password: 'a-strong-passphrase' }),
      expect.objectContaining({ withCredentials: false }),
    );
    expect(auth.isLoggedIn).toBe(true);
    expect(auth.csrfToken).toBe('mobile-csrf');
    const stored = JSON.parse(f.slots.get('mobile:auth-session') || '{}');
    expect(stored).toMatchObject({ token: 'mobile-token', username: 'newuser' });
  });

  it('reports the created account without retrying registration when the bearer exchange fails', async () => {
    const svc = await loadServices();
    f.preGet.mockResolvedValue({ headers: jsonHeaders, data: { success: true, csrfToken: 'pre-csrf' } });
    f.prePost.mockResolvedValue({
      headers: jsonHeaders,
      data: {
        success: true,
        data: { verificationRequired: true, user: { id: 'u1', username: 'newuser' } },
      },
    });
    f.apiPost.mockRejectedValueOnce({ response: { status: 503, data: { error: 'temporarily unavailable' } } });

    const auth = svc.useAuthStore();
    const result = await auth.register(
      {
        username: 'newuser',
        referralCode: 'invite-code',
        email: 'new@example.com',
        password: 'a-strong-passphrase',
        confirmPassword: 'a-strong-passphrase',
      },
      null,
      'captcha-token',
    );

    expect(result).toMatchObject({
      success: true,
      verificationRequired: true,
      sessionEstablished: false,
    });
    expect(auth.isLoggedIn).toBe(false);
    expect(f.slots.has('mobile:auth-session')).toBe(false);
    expect(f.prePost).toHaveBeenCalledTimes(1);
  });

  it('submits email verification with the mobile bearer and never the pre-auth cookie client', async () => {
    const svc = await loadServices();
    await svc.storeMobileAuthCredentials(
      { token: 'mobile-token', csrfToken: 'mobile-csrf', tokenExpiresIn: 3600 },
      'newuser',
    );
    f.apiPost.mockResolvedValue({
      headers: jsonHeaders,
      data: { success: true, data: { email: 'new@example.com', emailVerified: true } },
    });

    const auth = svc.useAuthStore();
    auth.user = {
      id: 'u1',
      username: 'newuser',
      email: 'new@example.com',
      emailVerified: false,
    } as typeof auth.user;

    const result = await auth.verifyEmailCode('123456');

    expect(result).toMatchObject({ success: true, reauthenticationRequired: false });
    expect(f.preGet).not.toHaveBeenCalled();
    expect(f.prePost).not.toHaveBeenCalled();
    expect(f.apiPost).toHaveBeenCalledWith(
      '/api/v1/auth/verify-email-code',
      { code: '123456' },
      expect.objectContaining({
        withCredentials: false,
        headers: expect.objectContaining({
          Authorization: 'Bearer mobile-token',
          'X-CSRF-Token': 'mobile-csrf',
        }),
      }),
    );
    expect(auth.user?.emailVerified).toBe(true);
  });

  it('fails verification closed when the mobile session is missing instead of using a registration cookie', async () => {
    const svc = await loadServices();
    const auth = svc.useAuthStore();
    const result = await auth.verifyEmailCode('123456');

    expect(result).toMatchObject({ success: false, sessionExpired: true });
    expect(f.apiPost).not.toHaveBeenCalled();
    expect(f.preGet).not.toHaveBeenCalled();
    expect(f.prePost).not.toHaveBeenCalled();
  });
});

describe('Android activation App Links', () => {
  it('parses only the exact HTTPS activation host/path and normalizes the token', async () => {
    const svc = await loadServices();
    expect(svc.parseActivationLink(`https://mourn.live/register?token=${TOKEN.toUpperCase()}`)).toEqual({
      token: TOKEN,
      invalid: false,
    });

    for (const url of [
      `http://mourn.live/register?token=${TOKEN}`,
      `https://www.mourn.live/register?token=${TOKEN}`,
      `https://mourn.live.evil.example/register?token=${TOKEN}`,
      `https://mourn.live/register/invite?token=${TOKEN}`,
      `https://mourn.live/register?token=${TOKEN}#fragment`,
      `https://mourn.live:8443/register?token=${TOKEN}`,
      `https://user@mourn.live/register?token=${TOKEN}`,
    ]) {
      expect(svc.parseActivationLink(url), url).toBeNull();
    }

    for (const url of [
      'https://mourn.live/register',
      `https://mourn.live/register?token=${TOKEN}&extra=1`,
      `https://mourn.live/register?token=${TOKEN}&token=${TOKEN}`,
      'https://mourn.live/register?token=not-a-token',
    ]) {
      expect(svc.parseActivationLink(url), url).toEqual({ token: null, invalid: true });
    }
  });

  it('consumes a cold-start native token once and navigates to the clean registration route', async () => {
    const svc = await loadServices();
    let pending: { token?: string; invalid?: boolean } | null = { token: TOKEN };
    f.plugin = {
      getPendingToken: vi.fn(async () => {
        const result = pending || {};
        pending = null;
        return result;
      }),
      addListener: vi.fn(async (event, listener) => {
        f.listeners.set(event, listener);
        return { remove: vi.fn() };
      }),
    };
    const router = {
      isReady: () => Promise.resolve(),
      currentRoute: { value: { path: '/' } },
      push: vi.fn(async () => undefined),
    };

    await svc.installMobileActivationLinks(router as never);
    await vi.waitFor(() => expect(svc.pendingActivationLink.value).toEqual({ token: TOKEN, invalid: false }));
    expect(router.push).toHaveBeenCalledWith({ path: '/register' });

    // A later warm-start signal must not replay the already consumed token.
    f.listeners.get('activationLinkAvailable')?.();
    await vi.waitFor(() => expect(f.plugin!.getPendingToken).toHaveBeenCalledTimes(2));
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(svc.pendingActivationLink.value).toEqual({ token: TOKEN, invalid: false });
    svc.resetMobileActivationLinksForTests();
  });

  it('delivers a warm-start link and shows an invalid state for a malformed matching link', async () => {
    const svc = await loadServices();
    let pending: { token?: string; invalid?: boolean } | null = null;
    f.plugin = {
      getPendingToken: vi.fn(async () => {
        const result = pending || {};
        pending = null;
        return result;
      }),
      addListener: vi.fn(async (event, listener) => {
        f.listeners.set(event, listener);
        return { remove: vi.fn() };
      }),
    };
    const router = {
      isReady: () => Promise.resolve(),
      currentRoute: { value: { path: '/login' } },
      push: vi.fn(async () => undefined),
    };

    await svc.installMobileActivationLinks(router as never);
    pending = { token: TOKEN };
    f.listeners.get('activationLinkAvailable')?.();
    await vi.waitFor(() => expect(svc.pendingActivationLink.value).toEqual({ token: TOKEN, invalid: false }));
    expect(router.push).toHaveBeenCalledWith({ path: '/register' });

    pending = { invalid: true };
    f.listeners.get('activationLinkAvailable')?.();
    await vi.waitFor(() => expect(svc.pendingActivationLink.value).toEqual({ token: null, invalid: true }));
    svc.resetMobileActivationLinksForTests();
  });

  it('locks the intent filter, native validation and asset association to the activation destination', async () => {
    const root = fileURLToPath(new URL('..', import.meta.url));
    const read = (rel: string) => readFileSync(`${root}${rel}`, 'utf8');

    const manifest = read('/src-capacitor/android/app/src/main/AndroidManifest.xml');
    expect(manifest).toMatch(/android:autoVerify="true"/);
    expect(manifest).toMatch(/android:scheme="https"/);
    expect(manifest).toMatch(/android:host="mourn\.live"/);
    expect(manifest).toMatch(/android:path="\/register"/);

    const activity = read(
      '/src-capacitor/android/app/src/main/java/bio/mourn/mobile/MainActivity.java',
    );
    expect(activity).toMatch(/registerPlugin\(ActivationLinkPlugin\.class\)/);
    expect(activity).toMatch(/ActivationLinkPlugin\.captureIntent\(getIntent\(\)\)/);
    expect(activity).toMatch(/onNewIntent[\s\S]*ActivationLinkPlugin\.captureIntent\(intent\)/);

    const plugin = read(
      '/src-capacitor/android/app/src/main/java/bio/mourn/mobile/ActivationLinkPlugin.java',
    );
    expect(plugin).toMatch(/ACTIVATION_HOST = "mourn\.live"/);
    expect(plugin).toMatch(/ACTIVATION_PATH = "\/register"/);
    expect(plugin).toMatch(/intent\.setData\(null\)/);
    expect(plugin).toMatch(/pendingToken = null/);

    const assetlinks = JSON.parse(read('/public/.well-known/assetlinks.json'));
    expect(assetlinks[0].relation).toContain('delegate_permission/common.handle_all_urls');
    expect(assetlinks[0].target.package_name).toBe('bio.mourn.mobile');
    expect(assetlinks[0].target.sha256_cert_fingerprints).toEqual([
      'FF:92:7D:58:32:60:BE:20:9D:4E:73:C4:CA:27:17:00:4E:66:2F:E3:9F:6E:6C:B2:1B:B3:17:9C:EF:0B:BF:79',
    ]);
  });
});

describe('registration onboarding entry points', () => {
  it('keeps the invite route reachable and verification authenticated', () => {
    const root = fileURLToPath(new URL('..', import.meta.url));
    const read = (rel: string) => readFileSync(`${root}${rel}`, 'utf8');

    expect(read('/src/pages/RegistrationApplicationPage.vue')).toMatch(
      /path:\s*'\/register\/invite'/,
    );
    expect(read('/src/pages/LoginPage.vue')).toMatch(/path:\s*'\/register\/invite'/);
    expect(read('/src/pages/RegisterPage.vue')).toMatch(/need an invitation\? apply/);
    expect(read('/src/pages/VerifyEmailPage.vue')).toMatch(/authStore\.verifyEmailCode/);
    expect(read('/src/pages/VerifyEmailPage.vue')).not.toMatch(/api\.post\(/);
    expect(read('/src/router/routes.ts')).toMatch(/path: '\/register\/invite'/);
    expect(read('/src/router/routes.ts')).toMatch(/path: '\/register'/);
  });
});
