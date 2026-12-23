import { computed, onMounted, onUnmounted, ref, watch, type WatchStopHandle } from 'vue';
import { useCallsStore } from 'src/stores/calls';
import { useLinksStore } from 'src/stores/links';
import { useAuthStore } from 'src/stores/auth';
import { isCallWindowLocation, isDesktopBuild, isTauriRuntime } from 'src/utils/platform';
import type { DesktopCallSnapshot } from 'src/calls/desktopWindow';

type InvokeFn = <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
const OPEN_TIMEOUT_MS = 15000;
const ENDED_LINGER_MS = 1800;

/**
 * Hosts an active desktop call in its own frameless Tauri window.
 *
 * The main window keeps owning the call engine, media and signalling; the call
 * window is a pure view/control surface. This composable pushes serializable
 * state snapshots to it and applies commands sent back. If the native window
 * cannot be created, `active` stays false so the in-app CallOverlay remains the
 * fallback.
 */
export function useDesktopCallWindow() {
  const calls = useCallsStore();
  const links = useLinksStore();
  const auth = useAuthStore();
  const desktop = isDesktopBuild && isTauriRuntime() && !isCallWindowLocation();
  const active = ref(false);
  const available = ref(false);

  let invokeFn: InvokeFn | null = null;
  let unlisteners: Array<() => void> = [];
  let stopWatch: WatchStopHandle | null = null;
  let opened = false;
  let opening = false;
  let ready = false;
  let mounted = false;
  let openTimer: ReturnType<typeof setTimeout> | null = null;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;
  let suppressedCallId: string | null = null;

  const snapshot = computed<DesktopCallSnapshot>(() => {
    const call = calls.call;
    const state = calls.state;
    const phase = state.phase;
    const role = 'role' in state ? state.role : null;
    const link = call ? links.links.find((row) => row.id === call.linkId) : undefined;
    const peer = link
      ? link.senderId === auth.user?.id
        ? link.receiver
        : link.sender
      : null;
    const peerName = peer?.profile?.displayName || peer?.username || 'Voice call';
    const initials =
      peerName
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase() ?? '')
        .join('') || '?';
    return {
      phase,
      role,
      incoming: role === 'callee',
      peerName,
      initials,
      avatarUrl:
        (peer as { profile?: { avatarUrl?: string | null } } | null)?.profile?.avatarUrl || '',
      callId: call?.id ?? null,
      linkId: call?.linkId ?? null,
      answeredAt: call?.answeredAt ?? null,
      endedAt: call?.endedAt ?? (phase === 'ENDED' ? new Date().toISOString() : null),
      muted: calls.muted,
      speaker: calls.speaker,
      sessionRelay: calls.sessionRelay,
      relayed: calls.stats ? calls.stats.relayed : null,
      qualityBucket: calls.stats ? calls.stats.qualityBucket : null,
      error: calls.error,
      reason: state.phase === 'ENDED' ? state.reason : null,
      canCall: calls.canCall,
      android: calls.android,
    };
  });

  function clearOpenTimer() {
    if (openTimer) {
      clearTimeout(openTimer);
      openTimer = null;
    }
  }
  function clearCloseTimer() {
    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
  }
  async function closeWindow() {
    clearCloseTimer();
    clearOpenTimer();
    opened = false;
    opening = false;
    ready = false;
    active.value = false;
    await invokeFn?.('close_call_window').catch(() => {});
  }
  async function syncNow() {
    if (!invokeFn || !mounted) return;
    const snap = snapshot.value;
    const busy = snap.phase !== 'IDLE' && snap.phase !== 'ENDED';
    if (busy) {
      if (suppressedCallId === (snap.callId ?? 'pending')) return;
      clearCloseTimer();
      if (opened) {
        if (ready) active.value = true;
        await invokeFn('update_call_window_state', { snapshot: snap }).catch(() => {});
        return;
      }
      if (opening) return;
      opening = true;
      available.value = false;
      try {
        await invokeFn('open_call_window', { snapshot: snap });
        opened = true;
        clearOpenTimer();
        openTimer = setTimeout(() => {
          if (!ready && mounted) {
            // Native window never reported ready: fall back to the in-app overlay.
            suppressedCallId = snapshot.value.callId ?? 'pending';
            available.value = true;
            active.value = false;
            void closeWindow();
          }
        }, OPEN_TIMEOUT_MS);
      } catch {
        suppressedCallId = snapshot.value.callId ?? 'pending';
        await closeWindow();
      } finally {
        opening = false;
      }
      return;
    }
    if (snap.phase === 'ENDED' && opened) {
      if (!ready) {
        await closeWindow();
        return;
      }
      active.value = true;
      await invokeFn('update_call_window_state', { snapshot: snap }).catch(() => {});
      if (!closeTimer) {
        closeTimer = setTimeout(() => {
          closeTimer = null;
          void closeWindow();
        }, ENDED_LINGER_MS);
      }
      return;
    }
    if (snap.phase === 'IDLE' && opened) await closeWindow();
  }
  async function handleCommand(action: string) {
    if (action === 'accept') await calls.accept();
    else if (action === 'decline') await calls.decline();
    else if (action === 'mute') calls.toggleMute();
    else if (action === 'speaker') await calls.toggleSpeaker();
    else if (action === 'hangup') {
      if (calls.busy) {
        await calls.hangup();
      } else {
        await closeWindow();
      }
    } else if (action === 'dismiss') {
      // Closing the call window hangs up without leaving an ended screen behind.
      await invokeFn?.('close_call_window').catch(() => {});
      opened = false;
      ready = false;
      clearOpenTimer();
      clearCloseTimer();
      if (calls.busy) await calls.hangup();
      active.value = false;
    }
  }

  onMounted(async () => {
    mounted = true;
    if (!desktop || typeof window === 'undefined') return;
    try {
      const [{ invoke }, event] = await Promise.all([
        import('@tauri-apps/api/core'),
        import('@tauri-apps/api/event'),
      ]);
      invokeFn = invoke as InvokeFn;
      available.value = true;
      unlisteners = [
        await event.listen<string>('call-window-command', (payload) => {
          void handleCommand(String(payload.payload ?? ''));
        }),
        await event.listen('call-window-ready', () => {
          clearOpenTimer();
          ready = true;
          active.value = true;
          void syncNow();
        }),
      ];
      stopWatch = watch(snapshot, () => void syncNow(), { immediate: true });
    } catch (err) {
      console.warn('[CallWindow] Native call window unavailable; using in-app overlay', err);
      available.value = true;
      active.value = false;
    }
  });

  onUnmounted(() => {
    mounted = false;
    stopWatch?.();
    stopWatch = null;
    unlisteners.splice(0).forEach((stop) => stop());
    clearCloseTimer();
    clearOpenTimer();
    if (opened) void invokeFn?.('close_call_window').catch(() => {});
    opened = false;
    ready = false;
    active.value = false;
  });

  return { active, available, desktop };
}
