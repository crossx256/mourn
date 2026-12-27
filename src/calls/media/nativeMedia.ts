import { isLinuxDesktop } from 'src/utils/desktopPlatform';
import { qualityBucket, type BrowserMediaOptions, type CallStats } from './browserMedia';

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
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window && isLinuxDesktop();

export async function nativeMediaSupport(load = tauriBridge): Promise<boolean> {
  try {
    return await (await load()).invoke<boolean>('native_call_support');
  } catch {
    return false;
  }
}
export async function nativeMicrophones(load = tauriBridge): Promise<{ label: string; value: string }[]> {
  return (await load()).invoke('native_call_microphones');
}

/** The shell rejects with the same codes BrowserMedia throws. */
function fail(error: unknown): never {
  throw new Error(typeof error === 'string' && /^[A-Z_]+$/.test(error) ? error : 'MEDIA_FAILED');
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
    else if (event.type === 'error') events.onError(event.code);
    else events.onStats({ ...event.stats, qualityBucket: qualityBucket(event.stats) });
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
    const bridge = await this.load();
    const muted = this.muted;
    const id = await bridge.invoke<number>('native_call_open', {
      options: {
        iceServers,
        attempt,
        muted,
        alwaysRelay: this.options.alwaysRelay,
        micDeviceId: this.options.micDeviceId || null,
      },
      events: bridge.channel<NativeEvent>(event => this.receive(event)),
    }).catch(fail);
    if (this.closed) {
      // Hung up while the microphone was opening.
      await bridge.invoke('native_call_close', { id }).catch(() => {});
      throw new Error('MEDIA_CLOSED');
    }
    this.bridge = bridge;
    this.id = id;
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
      return this.send<string>('native_call_offer');
    });
  }
  acceptOffer(sdp: string, iceServers: RTCIceServer[], attempt: number): Promise<string> {
    return this.step(async () => {
      if (this.id === null) await this.open(iceServers, attempt);
      this.attempt = attempt;
      return this.send<string>('native_call_accept', { sdp, attempt });
    });
  }
  setRemoteAnswer(sdp: string): Promise<void> {
    return this.step(() => this.send<void>('native_call_answer', { sdp }));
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
    return this.step(() => {
      this.attempt = attempt;
      return this.send<string>('native_call_restart', { iceServers: iceServers ?? null, attempt });
    });
  }
  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.id !== null && !this.closed) void this.bridge?.invoke('native_call_mute', { id: this.id, muted }).catch(() => {});
  }
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.pendingIce = [];
    if (this.id !== null) await this.bridge?.invoke('native_call_close', { id: this.id }).catch(() => {});
  }
}
