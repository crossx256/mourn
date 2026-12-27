import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const f = vi.hoisted(() => ({
  api: {
    config: vi.fn(),
    active: vi.fn(),
    ready: vi.fn(async () => {}),
    get: vi.fn(),
    create: vi.fn(),
    answer: vi.fn(),
    end: vi.fn(),
    decline: vi.fn(),
    ice: vi.fn(),
    history: vi.fn(),
    clearHistory: vi.fn(),
  },
  nativeSupport: vi.fn(),
  browserAvailable: false,
  options: {} as Record<string, any>,
  media: { startOutgoing: vi.fn(async () => 'offer'), acceptOffer: vi.fn(async () => 'answer'), setRemoteAnswer: vi.fn(async () => {}), addIce: vi.fn(async () => {}), restartIce: vi.fn(async () => 'restart'), setMuted: vi.fn(), close: vi.fn(async () => {}) },
}));
vi.mock('src/calls/api', () => ({ callsApi: f.api }));
vi.mock('src/calls/android', () => ({
  isAndroidCallsPlatform: () => false,
  AndroidCalls: {
    setIncomingEnabled: vi.fn(async () => {}),
    resetCallState: vi.fn(async () => {}),
    cancelIncoming: vi.fn(async () => {}),
  },
}));
vi.mock('src/utils/platform', () => ({ mobilePlatform: () => 'linux', isTauriRuntime: () => true }));
vi.mock('src/utils/desktopPlatform', () => ({ isLinuxDesktop: () => true }));
vi.mock('src/calls/media/nativeMedia', () => ({
  isNativeCallShell: () => true,
  nativeMediaSupport: f.nativeSupport,
  nativeMicrophones: vi.fn(async () => []),
  NativeMedia: class { kind = 'native'; constructor(options: Record<string, any>) { f.options = options; return { ...f.media }; } },
}));
vi.mock('src/calls/media/browserMedia', () => ({
  browserMediaSupport: () => f.browserAvailable ? { available: true } : { available: false, code: 'UNAVAILABLE' },
  BrowserMedia: class { kind = 'browser'; constructor(options: Record<string, any>) { f.options = options; return { ...f.media }; } },
}));
import { clearCallDiagnostics, callDiagnostics } from '../../src/calls/diagnostics';
import { setCallTransport, useCallsStore } from '../../src/stores/calls';

let store: ReturnType<typeof useCallsStore>;
beforeEach(() => {
  vi.clearAllMocks();
  clearCallDiagnostics();
  f.browserAvailable = false;
  f.api.config.mockResolvedValue({ enabled: true, protocolVersion: 1, signallingPolicy: 'memory-only-v1' });
  f.api.active.mockResolvedValue([]);
  f.api.history.mockResolvedValue({ calls: [], nextCursor: null, hasMore: false });
  setActivePinia(createPinia());
  store = useCallsStore();
  setCallTransport({ send: async () => {} });
});
afterEach(async () => {
  await store.destroy();
  setCallTransport(null);
});

describe('Linux native call selection', () => {
  it('keeps the sound-server reason and recovers once the server is available', async () => {
    f.nativeSupport.mockResolvedValue({ available: false, code: 'SOUND_SERVER_UNAVAILABLE' });
    await store.initialize('me', 'local');
    expect(store.supported).toBe(false);
    expect(store.mediaBackend).toBeNull();
    expect(store.supportCode).toBe('SOUND_SERVER_UNAVAILABLE');
    expect(store.canCall).toBe(false);
    expect(callDiagnostics().map(row => row.stage)).toContain('NATIVE_SUPPORT_SOUND_SERVER_UNAVAILABLE');

    f.nativeSupport.mockResolvedValue({ available: true, code: 'READY' });
    await store.refreshCallSupport();
    expect(store.supported).toBe(true);
    expect(store.mediaBackend).toBe('native');
    expect(store.supportCode).toBe('NATIVE_READY');
    await store.discardInterruptedCalls();
    expect(store.canCall).toBe(true);
  });

  it('does fall back to a genuinely available browser backend but keeps the native failure code', async () => {
    f.browserAvailable = true;
    f.nativeSupport.mockResolvedValue({ available: false, code: 'NATIVE_IPC_UNAVAILABLE' });
    await store.initialize('me', 'local');
    expect(store.supported).toBe(true);
    expect(store.mediaBackend).toBe('browser');
    expect(store.supportCode).toBe('BROWSER_FALLBACK_NATIVE_IPC_UNAVAILABLE');
    expect(callDiagnostics().map(row => row.stage)).toEqual(expect.arrayContaining([
      'NATIVE_SUPPORT_IPC_UNAVAILABLE', 'BROWSER_FALLBACK_READY',
    ]));
  });

  it('does not re-probe once native support is ready', async () => {
    f.nativeSupport.mockResolvedValue({ available: true, code: 'READY' });
    await store.initialize('me', 'local');
    await store.refreshCallSupport();
    expect(f.nativeSupport).toHaveBeenCalledTimes(1);
    expect(store.mediaBackend).toBe('native');
  });

  it('reports a missing microphone distinctly when no browser fallback exists', async () => {
    f.nativeSupport.mockResolvedValue({ available: false, code: 'NO_MICROPHONE' });
    await store.initialize('me', 'local');
    expect(store.supported).toBe(false);
    expect(store.supportCode).toBe('NO_MICROPHONE');
  });
});
