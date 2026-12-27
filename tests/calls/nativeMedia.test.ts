import { describe, expect, it, vi } from 'vitest';
import { NativeMedia, nativeMediaSupport, type NativeBridge, type NativeEvent } from '../../src/calls/media/nativeMedia';

function shell(overrides: Record<string, (args: Record<string, any>) => unknown> = {}) {
  const calls: [string, Record<string, any>][] = [];
  let emit: (event: NativeEvent) => void = () => {};
  const bridge: NativeBridge = {
    invoke: <T>(command: string, args: Record<string, any> = {}) => {
      calls.push([command, args]);
      const answer = overrides[command] ?? (() => ({ native_call_open: 7, native_call_offer: 'offer', native_call_accept: 'answer', native_call_restart: 'restart' })[command]);
      return Promise.resolve().then(() => answer(args)) as Promise<T>;
    },
    channel: <T>(receive: (message: T) => void) => { emit = receive as typeof emit; return {}; },
  };
  return { calls, load: () => Promise.resolve(bridge), emit: (event: NativeEvent) => emit(event), names: () => calls.map(([name]) => name) };
}
const events = () => ({ onIce: vi.fn(), onConnectionState: vi.fn(), onError: vi.fn(), onStats: vi.fn() });
const ice = [{ urls: 'turn:relay.example', username: 'u', credential: 'c' }];

describe('native call media', () => {
  it('captures nothing until the call starts', () => {
    const fake = shell();
    new NativeMedia({ alwaysRelay: false, events: events() }, fake.load);
    expect(fake.calls).toEqual([]);
  });

  it('opens with the chosen settings, then offers', async () => {
    const fake = shell();
    const media = new NativeMedia({ alwaysRelay: true, micDeviceId: 'mic', events: events() }, fake.load);
    media.setMuted(true);
    await expect(media.startOutgoing(ice, 1)).resolves.toBe('offer');
    expect(fake.calls[0]?.[1].options).toEqual({ iceServers: ice, attempt: 1, muted: true, alwaysRelay: true, micDeviceId: 'mic' });
    expect(fake.calls[1]).toEqual(['native_call_offer', { id: 7 }]);
  });

  it('holds candidates that arrive before an incoming call is answered', async () => {
    const fake = shell();
    const media = new NativeMedia({ alwaysRelay: false, events: events() }, fake.load);
    await media.addIce({ candidate: 'candidate:1' });
    await media.addIce(null);
    expect(fake.calls).toEqual([]);
    await expect(media.acceptOffer('sdp', ice, 1)).resolves.toBe('answer');
    expect(fake.names()).toEqual(['native_call_open', 'native_call_ice', 'native_call_accept']);
  });

  it('answers a restart on the call it already has', async () => {
    const fake = shell();
    const media = new NativeMedia({ alwaysRelay: false, events: events() }, fake.load);
    await media.acceptOffer('sdp', ice, 1);
    await media.acceptOffer('again', ice, 2);
    expect(fake.names().filter(name => name === 'native_call_open')).toHaveLength(1);
    await expect(media.restartIce(undefined)).resolves.toBe('restart');
    expect(fake.calls.at(-1)?.[1]).toEqual({ id: 7, iceServers: null, attempt: 3 });
  });

  it('passes events on, grading quality like the browser does', async () => {
    const fake = shell();
    const seen = events();
    const media = new NativeMedia({ alwaysRelay: false, events: seen }, fake.load);
    await media.startOutgoing(ice, 1);
    fake.emit({ type: 'ice', candidate: null, attempt: 1 });
    fake.emit({ type: 'state', state: 'connected', attempt: 1 });
    fake.emit({ type: 'error', code: 'MICROPHONE_ENDED' });
    fake.emit({ type: 'stats', stats: { rttMs: 300, jitterMs: 2, lossPct: 0, relayed: true, level: 0.5 } });
    expect(seen.onIce).toHaveBeenCalledWith(null, 1);
    expect(seen.onConnectionState).toHaveBeenCalledWith('connected', 1);
    expect(seen.onError).toHaveBeenCalledWith('MICROPHONE_ENDED');
    expect(seen.onStats).toHaveBeenCalledWith(expect.objectContaining({ qualityBucket: 'fair', relayed: true }));
    await media.close();
    fake.emit({ type: 'error', code: 'LATE' });
    expect(seen.onError).toHaveBeenCalledTimes(1);
  });

  it('keeps the error code and lets go when a step fails', async () => {
    const fake = shell({ native_call_offer: () => { throw 'SDP_UNAVAILABLE'; } });
    const media = new NativeMedia({ alwaysRelay: false, events: events() }, fake.load);
    await expect(media.startOutgoing(ice, 1)).rejects.toThrow('SDP_UNAVAILABLE');
    expect(fake.calls.at(-1)).toEqual(['native_call_close', { id: 7 }]);
  });

  it('closes a call that was hung up while the microphone was opening', async () => {
    let opened: (id: number) => void = () => {};
    const fake = shell({ native_call_open: () => new Promise<number>(resolve => { opened = resolve; }) });
    const media = new NativeMedia({ alwaysRelay: false, events: events() }, fake.load);
    const starting = media.startOutgoing(ice, 1);
    await vi.waitFor(() => expect(fake.calls).toHaveLength(1));
    await media.close();
    opened(9);
    await expect(starting).rejects.toThrow('MEDIA_CLOSED');
    expect(fake.calls.at(-1)).toEqual(['native_call_close', { id: 9 }]);
  });

  it('reports no support when the shell cannot reach a sound server', async () => {
    await expect(nativeMediaSupport(shell({ native_call_support: () => false }).load)).resolves.toBe(false);
    await expect(nativeMediaSupport(shell({ native_call_support: () => { throw new Error('unknown command'); } }).load)).resolves.toBe(false);
  });
});
