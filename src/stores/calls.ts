import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';
import { CallManager } from 'src/calls/callManager';
import type { CallTransport } from 'src/calls/callManager';
import type { MachineState } from 'src/calls/callMachine';
import type { CallBody, EndReason, ServerCall, ServerCallState } from 'src/calls/types';
import { END_REASONS } from 'src/calls/codec';
import type { CallStats } from 'src/calls/media/browserMedia';
import { BrowserMedia } from 'src/calls/media/browserMedia';
import { NativeMedia, isNativeCallShell, nativeMicrophones } from 'src/calls/media/nativeMedia';
import { resolveCallSupport, type CallSupport } from 'src/calls/media/selection';
import { recordCallStage } from 'src/calls/diagnostics';
import { callsApi } from 'src/calls/api';
import { AndroidCalls, isAndroidCallsPlatform } from 'src/calls/android';
import { callErrorMessage, isMissedCall } from 'src/components/calls/presentation';

// Vault owns encryption and live-only delivery. No offline replay or fallback signalling here.
let transport: CallTransport | null = null;
const managers = new Set<CallManager>();
export function setCallTransport(next: CallTransport | null) {
  transport = next;
  for (const manager of managers) manager.setTransport(next ?? unavailableTransport);
}
const unavailableTransport: CallTransport = {
  send: async () => {
    throw new Error('CALL_TRANSPORT_UNAVAILABLE');
  },
};
export const useCallsStore = defineStore('calls', () => {
  const state = shallowRef<MachineState>({ phase: 'IDLE' });
  const call = shallowRef<ServerCall | null>(null);
  const enabled = ref(false);
  const supported = ref(false);
  const supportCode = ref<string | null>(null);
  const mediaBackend = shallowRef<'native' | 'browser' | null>(null);
  const startupComplete = ref(false);
  const error = ref<string | null>(null);
  const history = shallowRef<ServerCall[]>([]);
  const linkHistory = shallowRef<Record<string, ServerCall[]>>({});
  const linkHistoryStatus = shallowRef<Record<string, 'idle' | 'loading' | 'ready' | 'error'>>({});
  const muted = ref(false);
  const speaker = ref(false);
  const stats = shallowRef<CallStats | null>(null);
  let focusMuted = false;
  const android = isAndroidCallsPlatform();
  const minimized = ref(false);
  const alwaysRelay = ref(false);
  const sessionRelay = ref(false);
  const ringtone = ref<'system' | 'silent'>('system');
  const vibrate = ref(true);
  // Device identifiers and labels are deliberately memory-only.
  const micDeviceId = ref('');
  const microphones = shallowRef<{ label: string; value: string }[]>([]);
  const microphoneLoading = ref(false);
  const microphoneError = ref<string | null>(null);
  // The Linux desktop places calls outside the webview.
  let nativeCalls = false;
  function setMicrophone(id: string) { if (!busy.value) micDeviceId.value = id; }
  async function loadMicrophones() {
    const current = epoch;
    if (!accountId || microphoneLoading.value) return;
    microphoneLoading.value = true;
    microphoneError.value = null;
    try {
      const rows = nativeCalls
        ? await nativeMicrophones()
        : (await navigator.mediaDevices.enumerateDevices())
          .filter(row => row.kind === 'audioinput' && row.deviceId)
          .map((row, index) => ({ label: row.label || `Microphone ${index + 1}`, value: row.deviceId }));
      if (current !== epoch) return;
      microphones.value = rows;
    } catch (cause) {
      if (current === epoch) {
        const code = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : '';
        microphoneError.value = nativeCalls && ['UNAVAILABLE', 'SOUND_SERVER_UNAVAILABLE'].includes(code)
          ? 'Audio server unavailable. Check that PulseAudio or PipeWire is running.'
          : 'Microphone list unavailable. Allow microphone access during a call, then refresh.';
      }
    } finally { if (current === epoch) microphoneLoading.value = false; }
  }
  function setRingtone(value: 'system' | 'silent') {
    ringtone.value = value;
    saveAlerts();
  }
  function setVibrate(value: boolean) { vibrate.value = value; saveAlerts(); }
  function nativeEligibility(enabled: boolean) {
    return { enabled, ringtone: ringtone.value, vibrate: vibrate.value };
  }
  function saveAlerts() {
    try { if (accountId) localStorage.setItem(`mourn_calls_alerts_${accountId}`, JSON.stringify({ ringtone: ringtone.value, vibrate: vibrate.value })); } catch { /* ephemeral preference */ }
    if (android && accountId && enabled.value && manager.value) {
      const current = epoch;
      void nativeFor(current, async () => {
        if (accountId && manager.value && enabled.value && supported.value) await AndroidCalls.setIncomingEnabled(nativeEligibility(true));
      }).catch(() => {});
    }
  }
  // Missed calls sit on the chat they belong to until that chat is opened. The
  // seen times stay on this device, like the other call preferences.
  const missedSeen = shallowRef<{ since: number; links: Record<string, number> }>({ since: 0, links: {} });
  const missedSeenKey = () => `mourn_calls_seen_${accountId}`;
  const missedCalls = computed(() => {
    const counts: Record<string, number> = {};
    for (const row of history.value) {
      if (!isMissedCall(row, missedOwner.value)) continue;
      if (Date.parse(row.createdAt) <= (missedSeen.value.links[row.linkId] ?? missedSeen.value.since)) continue;
      counts[row.linkId] = (counts[row.linkId] ?? 0) + 1;
    }
    return counts;
  });
  const missedOwner = ref('');
  function saveMissedSeen() {
    try { if (accountId) localStorage.setItem(missedSeenKey(), JSON.stringify(missedSeen.value)); } catch { /* ephemeral preference */ }
  }
  function loadMissedSeen() {
    missedOwner.value = accountId;
    // First run on this device: calls from before now are history, not news.
    let next = { since: Date.now(), links: {} as Record<string, number> };
    try {
      const saved = JSON.parse(localStorage.getItem(missedSeenKey()) || 'null') as typeof next | null;
      if (saved && Number.isFinite(saved.since) && saved.links && typeof saved.links === 'object') next = saved;
    } catch { /* ephemeral preference */ }
    missedSeen.value = next;
    saveMissedSeen();
  }
  function markMissedSeen(linkId: string) {
    // Server times, so a wrong clock here cannot hide or resurrect a call.
    const latest = history.value
      .filter((row) => row.linkId === linkId)
      .reduce((max, row) => Math.max(max, Date.parse(row.createdAt) || 0), 0);
    if (!latest) return;
    missedSeen.value = { ...missedSeen.value, links: { ...missedSeen.value.links, [linkId]: latest } };
    saveMissedSeen();
  }
  const manager = shallowRef<CallManager | null>(null);
  const linkHistoryRequests = new Map<string, number>();
  let epoch = 0;
  let recentRequest = 0;
  let accountId = '';
  let notificationPermissionAsked = false;
  let lastAccountId = '';
  let teardown: Promise<void> = Promise.resolve();
  let nativeQueue: Promise<void> = Promise.resolve();
  let supportProbe: Promise<void> | null = null;
  let configRevision = 0;
  function applySupport(support: CallSupport) {
    nativeCalls = support.native;
    supported.value = support.supported;
    supportCode.value = support.code;
    mediaBackend.value = support.backend;
  }
  // A sound server can start or recover after login. Retry only when the
  // native shell is present and calls are currently unavailable.
  async function refreshCallSupport() {
    const current = epoch;
    const active = manager.value;
    if (!accountId || !active || busy.value || supported.value || !isNativeCallShell() || supportProbe) {
      return supportProbe ?? undefined;
    }
    recordCallStage('NATIVE_SUPPORT_REPROBE');
    supportProbe = (async () => {
      try {
        const support = await resolveCallSupport();
        if (current !== epoch || active !== manager.value || busy.value) return;
        if (support.backend === mediaBackend.value && support.supported === supported.value && support.code === supportCode.value) return;
        applySupport(support);
        if (enabled.value && supported.value) await active.setEnabled(true);
      } catch {
        /* Keep the previous bounded status; the next focus or poll retries. */
      } finally {
        supportProbe = null;
      }
    })();
    return supportProbe;
  }
  function nativeFor(current: number, action: () => Promise<unknown>) {
    nativeQueue = nativeQueue.catch(() => {}).then(async () => {
      if (current === epoch) await action();
    });
    return nativeQueue;
  }
  const busy = computed(() => state.value.phase !== 'IDLE' && state.value.phase !== 'ENDED');
  const ready = computed(() => manager.value !== null && startupComplete.value);
  const canCall = computed(
    () => enabled.value && supported.value && ready.value && !busy.value,
  );
  const relayKey = () => `mourn_calls_relay_${accountId}`;
  // Android 13+ needs POST_NOTIFICATIONS before an incoming call can ring. Older
  // native builds lack the method; the in-app ringtone still covers foreground.
  async function requestNotificationPermission(force = false) {
    const plugin = AndroidCalls as unknown as { requestNotificationPermission?: () => Promise<{ granted: boolean }> };
    if (typeof plugin.requestNotificationPermission !== 'function') return;
    if (!force && notificationPermissionAsked) return;
    notificationPermissionAsked = true;
    try { await plugin.requestNotificationPermission(); } catch { /* prompt refused or backgrounded */ }
  }
  function setAlwaysRelay(value: boolean) {
    alwaysRelay.value = value;
    try {
      if (accountId) localStorage.setItem(relayKey(), String(value));
    } catch {
      /* ephemeral setting */
    }
  }
  async function initialize(userId: string, deviceId: string) {
    const stopped = destroy({ accountBoundary: !!lastAccountId && lastAccountId !== userId });
    const current = epoch;
    await stopped;
    if (current !== epoch) return;
    accountId = userId;
    lastAccountId = userId;
    const support = await resolveCallSupport();
    if (current !== epoch) return;
    applySupport(support);
    loadMissedSeen();
    try {
      alwaysRelay.value = localStorage.getItem(relayKey()) === 'true';
      const alerts = JSON.parse(localStorage.getItem(`mourn_calls_alerts_${accountId}`) || '{}') as { ringtone?: unknown; vibrate?: unknown };
      ringtone.value = alerts.ringtone === 'silent' ? 'silent' : 'system';
      vibrate.value = alerts.vibrate !== false;
    } catch {
      alwaysRelay.value = false;
    }
    let nativePreparation: Promise<void> | null = null;
    let nativeCallId: string | null = null;
    let notifiedId: string | null = null;
    const next: CallManager = new CallManager({
      api: callsApi,
      transport: transport ?? unavailableTransport,
      userId,
      localDeviceId: deviceId,
      prepareMedia: async () => {
        if (current !== epoch || !android || !next.call) return;
        if (!nativePreparation || nativeCallId !== next.call.id) {
          nativeCallId = next.call.id;
          const id = nativeCallId;
          nativePreparation = (async () => {
            const permission = await AndroidCalls.requestMicPermission();
            if (!permission.granted) throw new Error('MIC_PERMISSION_DENIED');
            if (current !== epoch || !next.busy || next.call?.id !== id) return;
            await AndroidCalls.startCallService({ callId: id, userInitiated: true });
          })();
        }
        await nativePreparation;
      },
      releaseMedia: async () => {
        if (!android) return;
        const id = nativeCallId;
        const preparation = nativePreparation;
        // Do not hold logout behind an OS permission prompt. The epoch/busy
        // checks prevent a late grant from starting a service; stopCallService
        // also cancels an already-pending native start for this captured id.
        void preparation?.catch(() => {});
        if (nativePreparation === preparation) {
          nativePreparation = null;
          nativeCallId = null;
        }
        if (id && (current === epoch || !manager.value)) await AndroidCalls.stopCallService({ callId: id });
      },
      createMedia: (events) => {
        const options = { alwaysRelay: sessionRelay.value, micDeviceId: micDeviceId.value, events };
        return nativeCalls ? new NativeMedia(options) : new BrowserMedia(options);
      },
      onStats: value => { if (current === epoch) stats.value = value; },
      onError: code => {
        if (current === epoch) {
          error.value = callErrorMessage(code);
          console.warn('[Calls] call error:', code);
        }
      },
      onChange: (nextState, nextCall) => {
        if (current !== epoch) return;
        if (
          ['IDLE', 'ENDED'].includes(state.value.phase) &&
          ['DIALING', 'RINGING'].includes(nextState.phase)
        ) {
          stats.value = null;
          sessionRelay.value = alwaysRelay.value;
          minimized.value = false;
        }
        state.value = nextState;
        call.value = nextCall;
        if (nextState.phase === 'ENDED' && nextCall) {
          const terminalState: ServerCallState =
            nextState.reason === 'declined' ? 'DECLINED' :
            nextState.reason === 'busy' ? 'BUSY' :
            nextState.reason === 'timeout' ? 'MISSED' :
            nextState.reason === 'cancelled' ? 'CANCELLED' :
            nextState.reason === 'failed' ? 'FAILED' : 'ENDED';
          const finished: ServerCall = {
            ...nextCall,
            state: terminalState,
            endReason: nextState.reason ?? null,
            endedAt: nextCall.endedAt ?? new Date().toISOString(),
          };
          history.value = [finished, ...history.value.filter((row) => row.id !== finished.id)];
          if (linkHistoryStatus.value[nextCall.linkId]) mergeLinkCalls(nextCall.linkId, finished);
          const linkId = nextCall.linkId;
          setTimeout(() => {
            if (current === epoch && linkHistoryStatus.value[linkId]) void loadLinkHistory(linkId, true);
          }, 900);
        }
        if (!android) return;
        if (nextState.phase === 'RINGING' && nextCall && notifiedId !== nextCall.id) {
          notifiedId = nextCall.id;
          const id = nextCall.id;
          void AndroidCalls.showIncoming({
            callId: id,
            linkId: nextCall.linkId,
            callerDeviceId: nextCall.callerDeviceId,
            expiresAt: nextCall.ringExpiresAt,
          })
            .then(() => {
              if (current === epoch && (state.value.phase !== 'RINGING' || call.value?.id !== id))
                void AndroidCalls.cancelIncoming({ callId: id }).catch(() => {});
            })
            .catch(() => {});
        } else if (nextState.phase !== 'RINGING' && notifiedId) {
          const id = notifiedId;
          notifiedId = null;
          void AndroidCalls.cancelIncoming({ callId: id }).catch(() => {});
        }
      },
      onEnded: () => {
        if (current === epoch) {
          muted.value = false;
          focusMuted = false;
          speaker.value = false;
          minimized.value = false;
        }
      },
    });
    managers.add(next);
    manager.value = next;
    await refreshConfig();
    // Boot explicitly discards interrupted calls once, after signal handlers are attached.
  }
  async function refreshConfig() {
    const current = epoch;
    const active = manager.value;
    if (!active || !accountId) return;
    const request = ++configRevision;
    try {
      const config = await callsApi.config();
      if (current !== epoch || request !== configRevision || active !== manager.value) return;
      enabled.value = config.enabled && config.protocolVersion === 1 && config.signallingPolicy === 'memory-only-v1';
      await active.setEnabled(enabled.value && supported.value);
      if (android) await nativeFor(current, async () => {
        if (request === configRevision && active === manager.value) {
          await AndroidCalls.setIncomingEnabled(nativeEligibility(enabled.value && supported.value));
          if (enabled.value && supported.value) await requestNotificationPermission();
        }
      });
    } catch {
      if (current === epoch && request === configRevision && active === manager.value) {
        enabled.value = false;
        await active.setEnabled(false);
        if (android) await nativeFor(current, async () => {
          if (request === configRevision && active === manager.value) await AndroidCalls.setIncomingEnabled({ enabled: false });
        }).catch(() => {});
      }
    }
  }
  async function run(action: () => Promise<unknown>) {
    const current = epoch;
    error.value = null;
    try {
      await action();
    } catch (cause) {
      const message = callErrorMessage(cause);
      if (current === epoch) {
        error.value = message;
        console.warn('[Calls] action failed:', message);
      }
    }
  }
  async function dial(linkId: string) {
    const current = epoch;
    const active = manager.value;
    minimized.value = false;
    await run(async () => {
      await refreshConfig();
      if (current !== epoch || active !== manager.value) return;
      if (!canCall.value) throw new Error('UNAVAILABLE');
      await active!.dial(linkId);
    });
  }
  async function receiveSignal(body: CallBody) {
    const active = manager.value;
    if (!active) throw new Error('CALL_MANAGER_UNAVAILABLE');
    await active.signal(body);
  }
  async function discardInterruptedCalls() {
    const current = epoch;
    const active = manager.value;
    if (!active || startupComplete.value) return;
    await active.discardInterruptedCalls();
    if (current !== epoch || active !== manager.value) return;
    startupComplete.value = true;
    void loadRecent();
  }
  async function receiveIncoming(callId: string) {
    const current = epoch;
    const active = manager.value;
    if (!active) return;
    await run(async () => {
      const incoming = await callsApi.get(callId);
      if (current === epoch) await active.incoming(incoming);
    });
  }
  async function receiveState(callId: string, hint?: { state: string; answeredDeviceId?: string | null; reason?: string | null }) {
    const current = epoch;
    const active = manager.value;
    if (!active) return;
    if (active.call?.id === callId && hint &&
      ['ENDED', 'MISSED', 'DECLINED', 'BUSY', 'CANCELLED', 'FAILED'].includes(hint.state)) {
      await active.event({ type: 'SERVER_STATE', callId, state: hint.state as ServerCallState,
        answeredDeviceId: null,
        reason: END_REASONS.includes(hint.reason as EndReason) ? hint.reason as EndReason : undefined,
      });
      return;
    }
    // A server hint may close a losing endpoint after REST access is withdrawn,
    // but never chooses the caller's winner, claims an answer or opens media.
    if (active.call?.id === callId && active.state.phase !== 'IDLE' &&
      active.state.role === 'callee' && hint?.state === 'ACTIVE' &&
      hint.answeredDeviceId && hint.answeredDeviceId !== active.state.localDeviceId) {
      await active.event({ type: 'SERVER_STATE', callId, state: 'ACTIVE', answeredDeviceId: hint.answeredDeviceId });
      return;
    }
    await run(async () => {
      const updated = await callsApi.get(callId);
      if (current === epoch) await active.serverState(updated);
    });
  }
  /** Newest calls across every chat, for the missed marks. Quiet: nothing waits on it. */
  async function loadRecent() {
    if (!accountId) return;
    const current = epoch;
    const request = ++recentRequest;
    try {
      const page = await callsApi.history();
      if (current === epoch && request === recentRequest) history.value = page.calls;
    } catch {
      /* the next reconnect retries */
    }
  }
  function mergeLinkCalls(linkId: string, row: ServerCall) {
    const existing = linkHistory.value[linkId] ?? [];
    const next = [row, ...existing.filter((item) => item.id !== row.id)].sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id.localeCompare(a.id),
    );
    linkHistory.value = { ...linkHistory.value, [linkId]: next };
  }
  async function loadLinkHistory(linkId: string, force = false) {
    if (!linkId || !accountId) return;
    const status = linkHistoryStatus.value[linkId];
    if (!force && (status === 'ready' || status === 'loading')) return;
    const current = epoch;
    const request = (linkHistoryRequests.get(linkId) ?? 0) + 1;
    linkHistoryRequests.set(linkId, request);
    linkHistoryStatus.value = { ...linkHistoryStatus.value, [linkId]: 'loading' };
    try {
      const page = await callsApi.history({ linkId });
      if (current !== epoch || request !== linkHistoryRequests.get(linkId)) return;
      linkHistory.value = { ...linkHistory.value, [linkId]: page.calls };
      linkHistoryStatus.value = { ...linkHistoryStatus.value, [linkId]: 'ready' };
    } catch {
      if (current === epoch && request === linkHistoryRequests.get(linkId))
        linkHistoryStatus.value = { ...linkHistoryStatus.value, [linkId]: 'error' };
    }
  }
  async function clearHistory(id?: string) {
    const current = epoch;
    await run(async () => {
      await callsApi.clearHistory(id);
      if (current !== epoch) return;
      if (id) {
        const next: Record<string, ServerCall[]> = {};
        for (const [key, rows] of Object.entries(linkHistory.value)) {
          next[key] = rows.filter((row) => row.id !== id);
        }
        linkHistory.value = next;
      } else {
        linkHistory.value = {};
        linkHistoryStatus.value = {};
        linkHistoryRequests.clear();
      }
      history.value = id ? history.value.filter((row) => row.id !== id) : [];
      // Read the authoritative target, not just an optimistic deletion.
      await loadRecent();
    });
  }
  function toggleMute() {
    if (!['CONNECTING', 'ACTIVE', 'RESTARTING'].includes(state.value.phase)) return;
    muted.value = !muted.value;
    manager.value?.setMuted(muted.value || focusMuted);
    if (android && call.value)
      void AndroidCalls.setMuted({ callId: call.value.id, muted: muted.value || focusMuted }).catch(() => {});
  }
  function audioFocusChanged(focus: string) {
    if (!busy.value) return;
    if (focus === 'loss') { void manager.value?.hangup(); return; }
    if (!['gain', 'loss-transient', 'duck'].includes(focus)) return;
    focusMuted = focus !== 'gain';
    manager.value?.setMuted(muted.value || focusMuted);
    if (android && call.value)
      void AndroidCalls.setMuted({ callId: call.value.id, muted: muted.value || focusMuted }).catch(() => {});
  }
  async function nativeServiceChanged(callId: string, serviceState: string) {
    if (call.value?.id !== callId || !busy.value || !['error', 'stopped'].includes(serviceState)) return;
    await run(async () => { await manager.value?.hangup(); });
  }
  async function toggleSpeaker() {
    if (!android || !call.value) return;
    const next = !speaker.value;
    const current = epoch;
    const id = call.value.id;
    try {
      await AndroidCalls.setAudioRoute({
        callId: call.value.id,
        route: next ? 'speaker' : 'earpiece',
      });
      if (current === epoch && call.value?.id === id) speaker.value = next;
    } catch {
      if (current === epoch && call.value?.id === id) error.value = 'Audio route unavailable.';
    }
  }
  function destroy(options: { accountBoundary?: boolean } = {}): Promise<void> {
    epoch++;
    startupComplete.value = false;
    const previous = manager.value;
    manager.value = null;
    if (previous) managers.delete(previous);
    state.value = { phase: 'IDLE' };
    call.value = null;
    history.value = [];
    linkHistory.value = {};
    linkHistoryStatus.value = {};
    linkHistoryRequests.clear();
    enabled.value = false;
    supported.value = false;
    supportCode.value = null;
    mediaBackend.value = null;
    error.value = null;
    muted.value = false;
    focusMuted = false;
    minimized.value = false;
    accountId = '';
    notificationPermissionAsked = false;
    micDeviceId.value = '';
    microphones.value = [];
    microphoneLoading.value = false;
    microphoneError.value = null;
    ringtone.value = 'system';
    vibrate.value = true;
    if (options.accountBoundary) lastAccountId = '';
    if (android && previous?.call)
      void AndroidCalls.cancelIncoming({ callId: previous.call.id }).catch(() => {});
    speaker.value = false;
    stats.value = null;
    const closing = previous?.logout() ?? Promise.resolve();
    teardown = Promise.allSettled([teardown, closing]).then(async () => {
      if (android && options.accountBoundary) {
        // Serialize the boundary reset before any replacement account is enabled.
        nativeQueue = nativeQueue.catch(() => {}).then(() => AndroidCalls.resetCallState());
        await nativeQueue;
      }
    });
    return teardown;
  }
  return {
    state,
    call,
    enabled,
    supported,
    supportCode,
    mediaBackend,
    error,
    history,
    linkHistory,
    linkHistoryStatus,
    missedCalls,
    markMissedSeen,
    muted,
    speaker,
    stats,
    android,
    minimized,
    alwaysRelay,
    sessionRelay,
    ringtone,
    vibrate,
    micDeviceId,
    microphones,
    microphoneLoading,
    microphoneError,
    setRingtone,
    setVibrate,
    setMicrophone,
    loadMicrophones,
    busy,
    ready,
    canCall,
    initialize,
    destroy,
    refreshConfig,
    refreshCallSupport,
    dial,
    receiveSignal,
    discardInterruptedCalls,
    announceReady: (callId: string) => manager.value?.announceReady(callId) ?? Promise.resolve(),
    peerReady: (callId: string, deviceId: string) => manager.value?.peerReady(callId, deviceId) ?? Promise.resolve(),
    receiveIncoming,
    receiveState,
    loadRecent,
    loadLinkHistory,
    clearHistory,
    setAlwaysRelay,
    toggleMute,
    audioFocusChanged,
    nativeServiceChanged,
    toggleSpeaker,
    accept: () =>
      run(async () => {
        await manager.value?.accept();
      }),
    decline: () =>
      run(async () => {
        await manager.value?.decline();
      }),
    hangup: () =>
      run(async () => {
        await manager.value?.hangup();
      }),
    socketChanged: (connected: boolean) =>
      run(async () => {
        await manager.value?.event({ type: connected ? 'SOCKET_RESTORED' : 'SOCKET_LOST' });
        // Calls missed while offline.
        if (connected && ready.value) void loadRecent();
      }),
    linkSevered: () =>
      run(async () => {
        await manager.value?.event({ type: 'LINK_SEVERED' });
      }),
    deviceRevoked: () =>
      run(async () => {
        await manager.value?.event({ type: 'DEVICE_REVOKED' });
      }),
  };
});
