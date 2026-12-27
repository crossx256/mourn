import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveCallSupport } from '../../src/calls/media/selection';
import { callDiagnostics, clearCallDiagnostics } from '../../src/calls/diagnostics';

const native = (available: boolean, code: string) => vi.fn(async () => ({ available, code } as never));
const browser = (available: boolean) => () => ({ available });

beforeEach(() => clearCallDiagnostics());

describe('call backend selection', () => {
  it('uses the native Linux engine when the shell reports ready', async () => {
    const support = await resolveCallSupport({
      nativeShell: true,
      platform: 'linux',
      probeNative: native(true, 'READY'),
      probeBrowser: browser(false),
    });
    expect(support).toEqual({ backend: 'native', native: true, supported: true, code: 'NATIVE_READY' });
    expect(callDiagnostics().map(row => row.stage)).toContain('NATIVE_SUPPORT_READY');
  });

  it('keeps sound-server unavailability instead of collapsing it to no support', async () => {
    const support = await resolveCallSupport({
      nativeShell: true,
      platform: 'linux',
      probeNative: native(false, 'SOUND_SERVER_UNAVAILABLE'),
      probeBrowser: browser(false),
    });
    expect(support).toEqual({
      backend: null,
      native: false,
      supported: false,
      code: 'SOUND_SERVER_UNAVAILABLE',
    });
    expect(callDiagnostics().map(row => row.stage)).toContain('NATIVE_SUPPORT_SOUND_SERVER_UNAVAILABLE');
  });

  it('reports missing microphones separately from IPC failures', async () => {
    const noMic = await resolveCallSupport({
      nativeShell: true,
      platform: 'linux',
      probeNative: native(false, 'NO_MICROPHONE'),
      probeBrowser: browser(false),
    });
    expect(noMic).toMatchObject({ supported: false, code: 'NO_MICROPHONE', backend: null });

    clearCallDiagnostics();
    const ipc = await resolveCallSupport({
      nativeShell: true,
      platform: 'linux',
      probeNative: native(false, 'NATIVE_IPC_UNAVAILABLE'),
      probeBrowser: browser(false),
    });
    expect(ipc).toMatchObject({ supported: false, code: 'NATIVE_IPC_UNAVAILABLE', backend: null });
    expect(callDiagnostics().map(row => row.stage)).toContain('NATIVE_SUPPORT_IPC_UNAVAILABLE');
  });

  it('treats a rejected native probe as an IPC failure and can still fall back', async () => {
    const failing = vi.fn(async () => { throw new Error('bridge gone'); });
    const support = await resolveCallSupport({
      nativeShell: true,
      platform: 'linux',
      probeNative: failing,
      probeBrowser: browser(true),
    });
    expect(support).toEqual({
      backend: 'browser',
      native: false,
      supported: true,
      code: 'BROWSER_FALLBACK_NATIVE_IPC_UNAVAILABLE',
    });
    expect(callDiagnostics().map(row => row.stage)).toContain('BROWSER_FALLBACK_READY');
  });

  it('only falls back to the browser when the browser really supports media', async () => {
    const fallback = await resolveCallSupport({
      nativeShell: true,
      platform: 'linux',
      probeNative: native(false, 'NO_MICROPHONE'),
      probeBrowser: browser(true),
    });
    expect(fallback).toEqual({
      backend: 'browser',
      native: false,
      supported: true,
      code: 'BROWSER_FALLBACK_NO_MICROPHONE',
    });

    clearCallDiagnostics();
    const unsupported = await resolveCallSupport({
      nativeShell: true,
      platform: 'linux',
      probeNative: native(false, 'NO_OUTPUT'),
      probeBrowser: browser(false),
    });
    expect(unsupported).toMatchObject({ backend: null, supported: false, code: 'NO_OUTPUT' });
    expect(callDiagnostics().some(row => row.stage === 'BROWSER_FALLBACK_READY')).toBe(false);
  });

  it('uses browser media outside the native shell, and never on iOS', async () => {
    const nativeProbe = native(true, 'READY');
    const browserReady = await resolveCallSupport({
      nativeShell: false,
      platform: 'windows',
      probeNative: nativeProbe,
      probeBrowser: browser(true),
    });
    expect(browserReady).toEqual({ backend: 'browser', native: false, supported: true, code: 'BROWSER_READY' });
    expect(nativeProbe).not.toHaveBeenCalled();

    const ios = await resolveCallSupport({
      nativeShell: false,
      platform: 'ios',
      probeNative: nativeProbe,
      probeBrowser: browser(true),
    });
    expect(ios).toEqual({ backend: null, native: false, supported: false, code: 'BROWSER_UNAVAILABLE' });
  });
});
