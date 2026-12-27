import { mobilePlatform } from 'src/utils/platform';
import { browserMediaSupport } from './browserMedia';
import { isNativeCallShell, nativeMediaSupport, type NativeSupport } from './nativeMedia';
import { recordCallStage } from '../diagnostics';

export type CallBackend = 'native' | 'browser';

export interface CallSupport {
  backend: CallBackend | null;
  native: boolean;
  supported: boolean;
  code: string;
}

export interface SupportInputs {
  nativeShell: boolean;
  probeNative: () => Promise<NativeSupport>;
  probeBrowser: () => { available: boolean; code?: string };
  platform: string;
}

const inputs = (): SupportInputs => ({
  nativeShell: isNativeCallShell(),
  probeNative: () => nativeMediaSupport(),
  probeBrowser: () => browserMediaSupport(),
  platform: mobilePlatform(),
});

function nativeStage(code: string) {
  if (code === 'SOUND_SERVER_UNAVAILABLE') return 'NATIVE_SUPPORT_SOUND_SERVER_UNAVAILABLE' as const;
  if (code === 'NO_MICROPHONE') return 'NATIVE_SUPPORT_NO_MICROPHONE' as const;
  if (code === 'NO_OUTPUT') return 'NATIVE_SUPPORT_NO_OUTPUT' as const;
  if (code === 'NATIVE_IPC_UNAVAILABLE') return 'NATIVE_SUPPORT_IPC_UNAVAILABLE' as const;
  return 'NATIVE_SUPPORT_UNAVAILABLE' as const;
}

/**
 * Decide which media backend owns calls on this device.
 *
 * On a Linux native shell, IPC errors and sound-server failures are distinct
 * from "no support": browser fallback is only used when the webview really
 * exposes WebRTC capture/playback, never as a silent substitute.
 */
export async function resolveCallSupport(overrides: Partial<SupportInputs> = {}): Promise<CallSupport> {
  const { nativeShell, probeNative, probeBrowser, platform } = { ...inputs(), ...overrides };
  let nativeCode = 'BROWSER_UNAVAILABLE';

  if (nativeShell) {
    let native: NativeSupport;
    try {
      native = await probeNative();
    } catch {
      native = { available: false, code: 'NATIVE_IPC_UNAVAILABLE' };
    }
    nativeCode = native.code;
    if (native.available) {
      recordCallStage('NATIVE_SUPPORT_READY');
      return { backend: 'native', native: true, supported: true, code: 'NATIVE_READY' };
    }
    recordCallStage(nativeStage(native.code));
  }

  let browser = { available: false };
  if (platform !== 'ios') {
    try {
      browser = probeBrowser();
    } catch {
      browser = { available: false };
    }
  }
  if (browser.available) {
    recordCallStage(nativeShell ? 'BROWSER_FALLBACK_READY' : 'BROWSER_SUPPORT_READY');
    return {
      backend: 'browser',
      native: false,
      supported: true,
      code: nativeShell ? `BROWSER_FALLBACK_${nativeCode}` : 'BROWSER_READY',
    };
  }

  if (nativeShell) {
    recordCallStage('SUPPORT_UNAVAILABLE');
    return { backend: null, native: false, supported: false, code: nativeCode };
  }
  recordCallStage('BROWSER_SUPPORT_UNAVAILABLE');
  return { backend: null, native: false, supported: false, code: 'BROWSER_UNAVAILABLE' };
}
