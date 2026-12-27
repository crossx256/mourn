<template>
  <aside
    v-if="calls.busy || (calls.state.phase === 'ENDED' && !dismissed)"
    class="call-overlay"
    :class="{ 'call-overlay--mini': minimized, 'call-overlay--hidden': hidden }"
    role="dialog"
    aria-label="Voice call"
    :aria-modal="!minimized"
  >
    <CallPanel
      :view="view"
      :compact="minimized"
      :can-compact="calls.state.phase !== 'RINGING'"
      :redial="calls.canCall && Boolean(calls.call)"
      @command="run"
      @compact="calls.minimized = $event"
      @dismiss="dismiss"
      @redial="calls.call && calls.dial(calls.call.linkId)"
    />
  </aside>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { useCallsStore } from 'src/stores/calls';
import { useLinksStore } from 'src/stores/links';
import { useAuthStore } from 'src/stores/auth';
import { callSnapshot } from 'src/components/calls/presentation';
import CallPanel from 'src/components/calls/CallPanel.vue';
import type { CallWindowCommand } from 'src/calls/desktopWindow';

const calls = useCallsStore();
// Kept mounted while the standalone desktop call window owns the visuals so
// ringtone/ringback/vibration watchers still run in the main window.
defineProps<{ hidden?: boolean }>();
const links = useLinksStore();
const auth = useAuthStore();
const dismissed = ref(false);
const minimized = computed(() => calls.minimized && calls.state.phase !== 'RINGING');
const view = computed(() => callSnapshot(calls, links.links, auth.user?.id));
let ringtone: HTMLAudioElement | null = null;
let vibrationTimer: ReturnType<typeof setInterval> | null = null;
let ringback: { stop: () => void } | null = null;

function stopAlerts() {
  ringtone?.pause();
  ringtone?.removeAttribute('src');
  ringtone = null;
  if (vibrationTimer) {
    clearInterval(vibrationTimer);
    vibrationTimer = null;
    if (typeof navigator !== 'undefined') navigator.vibrate?.(0);
  }
  ringback?.stop();
  ringback = null;
}

/** Caller-side ringback: two short tones until the callee answers. */
function startRingback() {
  if (ringback) return;
  const Ctor =
    typeof window !== 'undefined'
      ? (window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
      : undefined;
  if (!Ctor) return;
  try {
    const ctx = new Ctor();
    let timer: ReturnType<typeof setInterval> | null = null;
    const beep = (at: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 440;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(0.08, at + 0.03);
      gain.gain.setValueAtTime(0.08, at + 0.45);
      gain.gain.linearRampToValueAtTime(0, at + 0.5);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.55);
    };
    const pulse = () => {
      const t = ctx.currentTime;
      beep(t);
      beep(t + 0.7);
    };
    pulse();
    timer = setInterval(pulse, 3000);
    ringback = {
      stop: () => {
        if (timer) clearInterval(timer);
        timer = null;
        void ctx.close().catch(() => {});
      },
    };
  } catch {
    ringback = null;
  }
}

watch(
  () => [calls.state.phase, calls.ringtone, calls.vibrate] as const,
  ([phase, sound, vibrate]) => {
    stopAlerts();
    if (phase === 'DIALING') {
      startRingback();
      return;
    }
    if (phase !== 'RINGING') return;
    // Android keeps the native CallStyle notification; the in-app tone is only a
    // fallback while the app is actually visible (e.g. notification sound muted).
    const androidHidden =
      calls.android && typeof document !== 'undefined' && document.visibilityState !== 'visible';
    if (androidHidden) return;
    if (sound !== 'silent' && typeof Audio !== 'undefined') {
      ringtone = new Audio('/mourn_notification.mp3');
      ringtone.loop = true;
      ringtone.volume = 0.5;
      void ringtone.play().catch(() => {});
    }
    if (vibrate && typeof navigator !== 'undefined' && navigator.vibrate) {
      const pulse = () => navigator.vibrate([500, 300, 500]);
      pulse();
      vibrationTimer = setInterval(pulse, 2400);
    }
  },
  { immediate: true },
);

onUnmounted(stopAlerts);

function run(command: CallWindowCommand) {
  if (command === 'accept') void calls.accept();
  else if (command === 'decline') void calls.decline();
  else if (command === 'mute') calls.toggleMute();
  else if (command === 'speaker') void calls.toggleSpeaker();
  else void calls.hangup();
}

function dismiss() {
  dismissed.value = true;
  calls.error = null;
}

watch(
  () => calls.state.phase,
  () => {
    dismissed.value = false;
  },
);
</script>

<style scoped>
.call-overlay {
  position: fixed;
  z-index: 6500;
  right: max(16px, env(safe-area-inset-right));
  bottom: max(76px, env(safe-area-inset-bottom));
  box-sizing: border-box;
  width: min(320px, calc(100vw - 32px));
  height: 64px;
  border: 1px solid var(--dash-border-hover);
  border-radius: var(--m-radius-panel);
  background: rgb(var(--m-bg-rgb));
}
.call-overlay:not(.call-overlay--mini) {
  inset: var(--titlebar-height) 0 0;
  width: 100%;
  height: auto;
  padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom)
    env(safe-area-inset-left);
  border: 0;
}
/* Must come after the full-screen rule: the native desktop call window owns
   the visuals then, and this overlay must stay mounted (ringtone/ringback
   watchers) while being completely hidden. */
.call-overlay.call-overlay--hidden {
  display: none;
}
</style>
