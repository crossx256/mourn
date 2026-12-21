<template>
  <aside
    v-if="calls.busy || (calls.state.phase === 'ENDED' && !dismissed)"
    class="call-overlay"
    :class="{ 'call-overlay--mini': minimized, 'is-incoming': calls.state.phase === 'RINGING', 'call-overlay--hidden': hidden }"
    role="dialog"
    aria-label="Voice call"
    :aria-modal="!minimized"
    aria-live="polite"
  >
    <div v-if="!minimized" class="call-backdrop" aria-hidden="true" />

    <header class="call-topbar">
      <span class="call-encrypted">
        <q-icon name="sym_o_lock" size="13px" />
        ENCRYPTED
      </span>
      <div class="call-topbar-actions">
        <q-btn
          v-if="calls.busy && calls.state.phase !== 'RINGING'"
          flat
          dense
          :icon="minimized ? 'expand_more' : 'minimize'"
          :aria-label="minimized ? 'Expand call' : 'Minimize call'"
          @click="calls.minimized = !calls.minimized"
        />
        <q-btn v-else-if="!calls.busy" flat dense icon="close" aria-label="Dismiss call result" @click="dismiss" />
      </div>
    </header>

    <template v-if="minimized">
      <div class="call-mini-row">
        <div class="call-avatar call-avatar--mini" aria-hidden="true">
          <span>{{ initials }}</span>
        </div>
        <div class="call-mini-info">
          <strong>{{ peerLabel }}</strong>
          <span>{{ status }}<template v-if="calls.state.phase === 'ACTIVE'"> · {{ elapsed }}</template></span>
        </div>
        <q-btn flat round dense icon="call_end" color="negative" aria-label="End call" @click="calls.hangup()" />
      </div>
    </template>

    <template v-else>
      <div class="call-main">
        <div class="call-avatar-wrap">
          <span class="call-ripple call-ripple--one" aria-hidden="true" />
          <span class="call-ripple call-ripple--two" aria-hidden="true" />
          <div class="call-avatar" :style="ringStyle" aria-hidden="true">
            <span>{{ initials }}</span>
          </div>
        </div>

        <h2 class="call-name">{{ peerLabel }}</h2>
        <p class="call-status">
          {{ status }}<template v-if="calls.state.phase === 'ACTIVE'"> · {{ elapsed }}</template>
        </p>

        <div class="call-badges">
          <span class="call-badge">
            <q-icon name="sym_o_lock" size="11px" />
            {{ calls.sessionRelay ? 'Relay only — IP hidden' : 'Direct or relay' }}
          </span>
          <span v-if="calls.stats" class="call-badge" :class="`is-${calls.stats.qualityBucket}`">
            {{ calls.stats.qualityBucket }}
            <template v-if="calls.stats.relayed"> · Relay</template>
            <template v-else-if="calls.state.phase === 'ACTIVE'"> · Direct</template>
          </span>
        </div>
        <p v-if="calls.android" class="call-hint">Speaker and microphone are controlled by the Android call service.</p>
      </div>

      <div class="call-controls">
        <template v-if="calls.state.phase === 'RINGING'">
          <div class="call-control">
            <q-btn
              round
              unelevated
              color="negative"
              icon="call_end"
              label="Decline"
              class="call-btn call-btn--lg"
              @click="calls.decline()"
            />
          </div>
          <div class="call-control">
            <q-btn
              round
              unelevated
              color="positive"
              icon="call"
              label="Accept"
              class="call-btn call-btn--lg"
              @click="calls.accept()"
            />
          </div>
        </template>
        <template v-else-if="calls.busy">
          <div class="call-control">
            <q-btn
              round
              outline
              :icon="calls.muted ? 'mic_off' : 'mic'"
              label="Mute"
              :aria-pressed="calls.muted"
              :class="{ 'is-on': calls.muted }"
              class="call-btn"
              :disable="!['CONNECTING', 'ACTIVE', 'RESTARTING'].includes(calls.state.phase)"
              @click="calls.toggleMute()"
            />
          </div>
          <div v-if="calls.android" class="call-control">
            <q-btn
              round
              outline
              icon="volume_up"
              label="Speaker"
              :aria-pressed="calls.speaker"
              :class="{ 'is-on': calls.speaker }"
              class="call-btn"
              @click="calls.toggleSpeaker()"
            />
          </div>
          <div class="call-control">
            <q-btn
              round
              unelevated
              color="negative"
              icon="call_end"
              label="End"
              class="call-btn call-btn--end"
              @click="calls.hangup()"
            />
          </div>
        </template>
        <template v-else-if="calls.enabled && calls.call">
          <div class="call-control">
            <q-btn
              round
              unelevated
              icon="call"
              label="Call again"
              class="call-btn call-btn--lg"
              @click="calls.dial(calls.call!.linkId)"
            />
          </div>
        </template>
      </div>
    </template>
  </aside>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { useCallsStore } from 'src/stores/calls';
import { useLinksStore } from 'src/stores/links';
import { useAuthStore } from 'src/stores/auth';
import { endLabel, callDuration } from 'src/components/calls/presentation';

const calls = useCallsStore();
// Kept mounted while the standalone desktop call window owns the visuals so
// ringtone/ringback/vibration watchers still run in the main window.
defineProps<{ hidden?: boolean }>();
const links = useLinksStore();
const auth = useAuthStore();
const dismissed = ref(false);
const minimized = computed(() => calls.minimized && calls.state.phase !== 'RINGING');
const now = ref(Date.now());
let ticker: ReturnType<typeof setInterval> | null = null;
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
  const Ctor = typeof window !== 'undefined'
    ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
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

const elapsed = computed(() => callDuration(calls.call ?? { answeredAt: null, endedAt: null }, now.value));

const peerLabel = computed(() => {
  const link = links.links.find((row) => row.id === calls.call?.linkId);
  if (!link) return 'Voice call';
  const peer = link.senderId === auth.user?.id ? link.receiver : link.sender;
  return peer.profile?.displayName || peer.username;
});

const initials = computed(() => {
  const parts = peerLabel.value.trim().split(/\s+/).slice(0, 2);
  return parts.map((part) => part[0]?.toUpperCase() ?? '').join('') || '?';
});

/** Voice-reactive avatar: the ring grows with the peer's inbound audio level. */
const level = computed(() => {
  const value = Number((calls.stats as { level?: number } | null)?.level ?? 0);
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
});
const ringStyle = computed(() => ({
  boxShadow: `0 0 0 ${Math.round(2 + level.value * 14)}px rgb(var(--m-accent-rgb) / ${(0.18 + level.value * 0.35).toFixed(2)})`,
}));

watch(
  () => calls.state.phase,
  (phase) => {
    if (ticker) {
      clearInterval(ticker);
      ticker = null;
    }
    if (phase === 'ACTIVE') {
      now.value = Date.now();
      ticker = setInterval(() => {
        now.value = Date.now();
      }, 1000);
    }
  },
  { immediate: true },
);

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
    const androidHidden = calls.android && typeof document !== 'undefined' && document.visibilityState !== 'visible';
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

onUnmounted(() => {
  if (ticker) clearInterval(ticker);
  stopAlerts();
});

const status = computed(() => {
  if (calls.error) return calls.error;
  const state = calls.state;
  if (state.phase === 'ENDED') return endLabel(state.reason, state.role === 'callee');
  return {
    IDLE: '',
    DIALING: 'Calling…',
    RINGING: 'Incoming voice call',
    ACCEPTING: 'Accepting…',
    CONNECTING: 'Connecting…',
    ACTIVE: 'Connected',
    RESTARTING: 'Reconnecting…',
  }[state.phase];
});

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
  bottom: max(76px, env(safe-area-inset-bottom));
  right: 16px;
  width: min(360px, calc(100vw - 32px));
  padding: 20px;
  color: rgb(var(--m-text-rgb));
  background: rgb(var(--m-surface-rgb));
  border: 1px solid rgb(var(--m-border-rgb));
  box-shadow: 0 8px 32px rgb(var(--m-bg-rgb) / 0.3);
  font-family: monospace;
}
.call-overlay--hidden {
  display: none;
}
.call-overlay:not(.call-overlay--mini) {
  inset: 0;
  width: 100%;
  height: 100dvh;
  box-sizing: border-box;
  padding: max(24px, env(safe-area-inset-top)) max(20px, env(safe-area-inset-right)) max(24px, env(safe-area-inset-bottom)) max(20px, env(safe-area-inset-left));
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  overflow-y: auto;
  border: none;
}
.call-backdrop {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background:
    radial-gradient(circle at 50% 12%, rgb(var(--m-accent-rgb) / 0.16), transparent 55%),
    radial-gradient(circle at 50% 95%, rgb(var(--m-surface-rgb) / 0.9), rgb(var(--m-bg-rgb)) 75%);
}
.call-topbar,
.call-main,
.call-controls,
.call-mini-row {
  position: relative;
  z-index: 1;
}
.call-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.call-encrypted {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border: 1px solid rgb(var(--m-border-rgb));
  font-size: 9px;
  letter-spacing: 0.16em;
  color: rgb(var(--m-textMuted-rgb));
}
.call-main {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 6px;
  margin-top: 6vh;
}
.call-avatar-wrap {
  position: relative;
  display: grid;
  place-items: center;
  width: 148px;
  height: 148px;
  margin-bottom: 14px;
}
.call-ripple {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  border: 1px solid rgb(var(--m-accent-rgb) / 0.35);
  opacity: 0;
  animation: call-ripple 2.6s ease-out infinite;
}
.call-ripple--two {
  animation-delay: 1.3s;
}
.call-avatar {
  display: grid;
  place-items: center;
  width: 112px;
  height: 112px;
  border-radius: 50%;
  border: 1px solid rgb(var(--m-borderStrong-rgb));
  background: rgb(var(--m-card-rgb));
  font-size: 34px;
  letter-spacing: 0.04em;
  color: rgb(var(--m-text-rgb));
  transition: box-shadow 0.4s ease;
}
.call-avatar--mini {
  width: 36px;
  height: 36px;
  font-size: 12px;
  flex: 0 0 36px;
}
.call-name {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
  letter-spacing: 0.01em;
}
.call-status {
  margin: 0;
  font-size: 12px;
  color: rgb(var(--m-textMuted-rgb));
}
.call-badges {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 6px;
  margin-top: 8px;
}
.call-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border: 1px solid rgb(var(--m-border-rgb));
  font-size: 10px;
  color: rgb(var(--m-textMuted-rgb));
}
.call-badge.is-poor {
  border-color: rgb(var(--m-danger-rgb) / 0.5);
  color: rgb(var(--m-danger-rgb));
}
.call-badge.is-fair {
  border-color: rgb(var(--m-warning-rgb) / 0.5);
  color: rgb(var(--m-warning-rgb));
}
.call-hint {
  margin: 10px 0 0;
  font-size: 10px;
  color: rgb(var(--m-textFaint-rgb));
  max-width: 320px;
}
.call-controls {
  display: flex;
  justify-content: center;
  gap: 26px;
  padding-bottom: 6vh;
}
.call-control {
  display: flex;
  flex-direction: column;
  align-items: center;
}
.call-btn {
  min-width: 64px;
  font-size: 11px;
}
.call-btn.is-on {
  color: rgb(var(--m-accent-rgb));
  border-color: rgb(var(--m-accent-rgb));
}
.call-btn--lg {
  min-width: 84px;
  min-height: 84px;
}
.call-overlay--mini {
  padding: 12px;
  right: max(16px, env(safe-area-inset-right));
}
.call-mini-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 6px;
}
.call-mini-info {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  font-size: 11px;
}
.call-mini-info strong {
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.call-mini-info span {
  color: rgb(var(--m-textMuted-rgb));
}
@keyframes call-ripple {
  0% {
    transform: scale(0.82);
    opacity: 0.8;
  }
  100% {
    transform: scale(1.28);
    opacity: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .call-ripple {
    animation: none;
  }
}
</style>
