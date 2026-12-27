import { isLinuxDesktop } from 'src/utils/desktopPlatform';
import { isTauriRuntime } from 'src/utils/platform';
import { qualityBucket, type BrowserMediaOptions, type CallStats } from './browserMedia';
import { recordCallStage } from '../diagnostics';

/**
 * Calls on the Linux desktop, where the webview has no WebRTC. The same job as
 * BrowserMedia, done by src-tauri/src/native_call; signalling stays here.
 */
export interface NativeBridge {
  invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
  channel<T>(receive: (message: T) => void): unknown;
}
export type NativeEvent =
  | { type: 'ice'; candidate: RTCIceCandidateInit | null; attempt: number }
  | { type: 'state'; state: RTCPeerConnectionState; attempt: number }
  | { type: 'error'; code: string }
  | { type: 'stats'; stats: Omit<CallStats, 'qualityBucket'> };

async function tauriBridge(): Promise<NativeBridge> {
  const { invoke, Channel } = await import('@tauri-apps/api/core');
  return {
    invoke,
    channel<T>(receive: (message: T) => void) {
      const channel = new Channel<T>();
      channel.onmessage = receive;
      return channel;
    },
  };
}

export const isNativeCallShell = (): boolean =>
  typeof window !== 'undefined' && isTauriRuntime() && isLinuxDesktop();

export type NativeSupportCode =
  | 'READY'
  | 'SOUND_SERVER_UNAVAILABLE'
  | 'NO_MICROPHONE'
  | 'NO_OUTPUT'
  | 'NATIVE_IPC_UNAVAILABLE';

export interface NativeSupport {
  available: boolean;
  code: NativeSupportCode;
}

const NATIVE_CODES: readonly NativeSupportCode[] = [
  'READY',
  'SOUND_SERVER_UNAVAILABLE',
  'NO_MICROPHONE',
  'NO_OUTPUT',
  'NATIVE_IPC_UNAVAILABLE',
];

function normalizeSupport(value: unknown): NativeSupport {
  if (typeof value === 'boolean') {
    return value
      ? { available: true, code: 'READY' }
      : { available: false, code: 'SOUND_SERVER_UNAVAILABLE' };
  }
  if (value && typeof value === 'object') {
    const row = value as { available?: unknown; code?: unknown };
    const available = row.available === true;
    const code = typeof row.code === 'string' && (NATIVE_CODES as readonly string[]).includes(row.code)
      ? (row.code as NativeSupportCode)
      : available ? 'READY' : 'SOUND_SERVER_UNAVAILABLE';
    return { available, code: available ? code : (code === 'READY' ? 'SOUND_SERVER_UNAVAILABLE' : code) };
  }
  return { available: false, code: 'NATIVE_IPC_UNAVAILABLE' };
}

/**
 * Probe the native shell without conflating an IPC/ACL error with a sound
 * server that is merely unavailable. New shells expose a structured status;
 * older shells only have the boolean probe and are still understood.
 */
export async function nativeMediaSupport(load = tauriBridge): Promise<NativeSupport> {
  let bridge: NativeBridge;
  try {
    bridge = await load();
  } catch {
    return { available: false, code: 'NATIVE_IPC_UNAVAILABLE' };
  }
  try {
    return normalizeSupport(await bridge.invoke<unknown>('native_call_status'));
  } catch {
    try {
      return normalizeSupport(await bridge.invoke<unknown>('native_call_support'));
    } catch {
      return { available: false, code: 'NATIVE_IPC_UNAVAILABLE' };
    }
  }
}
export async function nativeMicrophones(load = tauriBridge): Promise<{ label: string; value: string }[]> {
  return (await load()).invoke('native_call_microphones');
}

/** The shell rejects with the same codes BrowserMedia throws. */
function fail(error: unknown): never {
  throw new Error(typeof error === 'string' && /^[A-Z_]+$/.test(error) ? error : 'MEDIA_FAILED');
}

function codeOf(error: unknown): string | undefined {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  return undefined;
}

export class NativeMedia {
  readonly kind = 'native' as const;
  private bridge: NativeBridge | null = null;
  private id: number | null = null;
  private starting = false;
  private closed = false;
  private muted = false;
  private attempt = 1;
  private pendingIce: RTCIceCandidateInit[] = [];

  // Constructing an incoming call must not capture audio.
  constructor(private options: BrowserMediaOptions, private load = tauriBridge) {}

  private receive(event: NativeEvent): void {
    if (this.closed) return;
    const { events } = this.options;
    if (event.type === 'ice') events.onIce(event.candidate, event.attempt);
    else if (event.type === 'state') events.onConnectionState(event.state, event.attempt);
    else if (event.type === 'error') {
      recordCallStage('MEDIA_EVENT_ERROR', { code: event.code });
      events.onError(event.code);
    } else events.onStats({ ...event.stats, qualityBucket: qualityBucket(event.stats) });
  }

  private async send<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
    if (this.closed || !this.bridge || this.id === null) throw new Error('MEDIA_CLOSED');
    const result = await this.bridge.invoke<T>(command, { id: this.id, ...args }).catch(fail);
    if (this.closed) throw new Error('MEDIA_CLOSED');
    return result;
  }

  private async open(iceServers: RTCIceServer[], attempt: number): Promise<void> {
    if (this.closed || this.starting) throw new Error('MEDIA_ALREADY_STARTED');
    this.starting = true;
    this.attempt = attempt;
    recordCallStage('NATIVE_OPEN_REQUESTED', { attempt });
    let bridge: NativeBridge;
    try {
      bridge = await this.load();
    } catch (error) {
      recordCallStage('NATIVE_OPEN_FAILED', { attempt, code: 'IPC_UNAVAILABLE' });
      throw error;
    }
    const muted = this.muted;
    let id: number;
    try {
      id = await bridge.invoke<number>('native_call_open', {
        options: {
          iceServers,
          attempt,
          muted,
          alwaysRelay: this.options.alwaysRelay,
          micDeviceId: this.options.micDeviceId || null,
        },
        events: bridge.channel<NativeEvent>(event => this.receive(event)),
      }).catch(fail);
    } catch (error) {
      recordCallStage('NATIVE_OPEN_FAILED', { attempt, code: codeOf(error) });
      throw error;
    }
    if (this.closed) {
      // Hung up while the microphone was opening.
      await bridge.invoke('native_call_close', { id }).catch(() => {});
      throw new Error('MEDIA_CLOSED');
    }
    this.bridge = bridge;
    this.id = id;
    recordCallStage('NATIVE_OPEN_READY', { attempt });
    if (this.muted !== muted) this.setMuted(this.muted);
    for (const candidate of this.pendingIce.splice(0)) await this.send('native_call_ice', { candidate });
  }

  /** A failed step ends the call's media, as in BrowserMedia. */
  private async step<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      await this.close();
      throw error;
    }
  }

  startOutgoing(iceServers: RTCIceServer[], attempt: number): Promise<string> {
    return this.step(async () => {
      await this.open(iceServers, attempt);
      const offer = await this.send<string>('native_call_offer');
      recordCallStage('NATIVE_OFFER_SENT', { attempt });
      return offer;
    });
  }
  acceptOffer(sdp: string, iceServers: RTCIceServer[], attempt: number): Promise<string> {
    return this.step(async () => {
      if (this.id === null) await this.open(iceServers, attempt);
      this.attempt = attempt;
      const answer = await this.send<string>('native_call_accept', { sdp, attempt });
      recordCallStage('NATIVE_ACCEPT_SENT', { attempt });
      return answer;
    });
  }
  setRemoteAnswer(sdp: string): Promise<void> {
    return this.step(async () => {
      await this.send<void>('native_call_answer', { sdp });
      recordCallStage('NATIVE_ANSWER_APPLIED', { attempt: this.attempt });
    });
  }
  async addIce(candidate: RTCIceCandidateInit | null): Promise<void> {
    // The end-of-candidates marker means nothing to the shell.
    if (this.closed || !candidate) return;
    if (this.id === null) {
      if (this.pendingIce.length >= 256) throw new Error('ICE_QUEUE_FULL');
      this.pendingIce.push(candidate);
      return;
    }
    await this.send('native_call_ice', { candidate });
  }
  restartIce(iceServers?: RTCIceServer[], attempt = this.attempt + 1): Promise<string> {
    return this.step(async () => {
      this.attempt = attempt;
      const offer = await this.send<string>('native_call_restart', { iceServers: iceServers ?? null, attempt });
      recordCallStage('NATIVE_RESTART', { attempt });
      return offer;
    });
  }
  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.id !== null && !this.closed) {
      const id = this.id;
      const code = muted ? 'MUTED' : 'UNMUTED';
      recordCallStage('NATIVE_MUTE', { code });
      void this.bridge?.invoke('native_call_mute', { id, muted }).catch(() => {
        recordCallStage('NATIVE_MUTE_FAILED', { code });
      });
    }
  }
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.pendingIce = [];
    recordCallStage('NATIVE_CLOSE');
    if (this.id !== null) await this.bridge?.invoke('native_call_close', { id: this.id }).catch(() => {});
  }
}
