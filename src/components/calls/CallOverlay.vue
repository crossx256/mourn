<template>
  <aside
    v-if="calls.busy || (calls.state.phase === 'ENDED' && !dismissed)"
    class="call-overlay"
    :class="{
      'call-overlay--mini': minimized,
      'is-incoming': calls.state.phase === 'RINGING',
      'is-ended': calls.state.phase === 'ENDED',
      'call-overlay--hidden': hidden,
    }"
    role="dialog"
    aria-label="Voice call"
    :aria-modal="!minimized"
    aria-live="polite"
  >
    <div v-if="!minimized" class="call-backdrop" aria-hidden="true" />

    <header class="call-topbar">
      <span class="call-encrypted">
        <q-icon name="sym_o_lock" size="11px" />
        <span>encrypted</span>
      </span>
      <div class="call-topbar-actions">
        <button
          v-if="calls.busy && calls.state.phase !== 'RINGING'"
          type="button"
          class="call-icon-btn"
          :aria-label="minimized ? 'Expand call' : 'Minimize call'"
          @click="calls.minimized = !calls.minimized"
        >
          <q-icon :name="minimized ? 'open_in_full' : 'minimize'" size="15px" />
        </button>
        <button
          v-else-if="!calls.busy"
          type="button"
          class="call-icon-btn"
          aria-label="Dismiss call result"
          @click="dismiss"
        >
          <q-icon name="close" size="15px" />
        </button>
      </div>
    </header>

    <template v-if="minimized">
      <div class="call-mini-row">
        <div class="call-avatar call-avatar--mini" aria-hidden="true">
          <span>{{ initials }}</span>
          <i class="call-online-dot" />
        </div>
        <div class="call-mini-info">
          <strong>{{ peerLabel }}</strong>
          <span
            >{{ status
            }}<template v-if="calls.state.phase === 'ACTIVE'"> · {{ elapsed }}</template></span
          >
        </div>
        <button type="button" class="call-mini-end" aria-label="End call" @click="calls.hangup()">
          <q-icon name="call_end" size="17px" />
        </button>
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
          <span class="call-status-dot" aria-hidden="true" />
          {{ status }}
        </p>
        <p v-if="calls.state.phase === 'ACTIVE'" class="call-timer">{{ elapsed }}</p>

        <div class="call-pills">
          <span class="call-pill">
            <q-icon name="sym_o_lock" size="11px" />
            {{ calls.sessionRelay ? 'Relay · IP hidden' : 'E2E encrypted' }}
          </span>
          <span
            v-if="calls.stats && calls.state.phase !== 'ENDED'"
            class="call-pill"
            :class="`is-${calls.stats.qualityBucket}`"
          >
            <i class="call-pill-dot" />
            {{ calls.stats.qualityBucket }}
            <template v-if="calls.stats.relayed"> · relay</template>
            <template v-else-if="calls.state.phase === 'ACTIVE'"> · direct</template>
          </span>
        </div>
        <p v-if="calls.android" class="call-hint">
          speaker and microphone are controlled by the android call service.
        </p>
      </div>

      <div class="call-controls">
        <template v-if="calls.state.phase === 'RINGING'">
          <button
            type="button"
            class="call-action call-action--danger"
            aria-label="Decline call"
            @click="calls.decline()"
          >
            <span class="call-action-ring"><q-icon name="call_end" size="26px" /></span>
            <span class="call-action-label">decline</span>
          </button>
          <button
            type="button"
            class="call-action call-action--accept"
            aria-label="Accept call"
            @click="calls.accept()"
          >
            <span class="call-action-ring"><q-icon name="call" size="26px" /></span>
            <span class="call-action-label">accept</span>
          </button>
        </template>
        <template v-else-if="calls.busy">
          <button
            type="button"
            class="call-action"
            :class="{ 'is-on': calls.muted }"
            :aria-label="calls.muted ? 'Unmute' : 'Mute'"
            :aria-pressed="calls.muted"
            :disabled="!['CONNECTING', 'ACTIVE', 'RESTARTING'].includes(calls.state.phase)"
            @click="calls.toggleMute()"
          >
            <span class="call-action-ring">
              <q-icon :name="calls.muted ? 'mic_off' : 'mic'" size="22px" />
            </span>
            <span class="call-action-label">{{ calls.muted ? 'Unmute' : 'Mute' }}</span>
          </button>
          <button
            v-if="calls.android"
            type="button"
            class="call-action"
            :class="{ 'is-on': calls.speaker }"
            aria-label="Speaker"
            :aria-pressed="calls.speaker"
            @click="calls.toggleSpeaker()"
          >
            <span class="call-action-ring"><q-icon name="volume_up" size="22px" /></span>
            <span class="call-action-label">speaker</span>
          </button>
          <button
            type="button"
            class="call-action call-action--end"
            aria-label="End call"
            @click="calls.hangup()"
          >
            <span class="call-action-ring"><q-icon name="call_end" size="26px" /></span>
            <span class="call-action-label">end</span>
          </button>
        </template>
        <template v-else-if="calls.enabled && calls.call">
          <button
            type="button"
            class="call-action call-action--accept"
            aria-label="Call again"
            @click="calls.dial(calls.call!.linkId)"
          >
            <span class="call-action-ring"><q-icon name="call" size="26px" /></span>
            <span class="call-action-label">call again</span>
          </button>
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
import { callDuration, callStatusLabel } from 'src/components/calls/presentation';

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

const elapsed = computed(() =>
  callDuration(calls.call ?? { answeredAt: null, endedAt: null }, now.value),
);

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

onUnmounted(() => {
  if (ticker) clearInterval(ticker);
  stopAlerts();
});

const incoming = computed(() => {
  const state = calls.state as { phase: string; role?: string };
  return state.phase === 'RINGING' || state.role === 'callee';
});
const status = computed(() =>
  callStatusLabel(
    calls.state.phase,
    calls.state.phase === 'ENDED' ? (calls.state.reason ?? null) : null,
    incoming.value,
    calls.error,
  ),
);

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
  width: min(372px, calc(100vw - 32px));
  padding: 16px;
  color: rgb(var(--m-text-rgb));
  background:
    radial-gradient(120% 80% at 50% 0%, rgb(var(--m-accent-rgb) / 0.14), transparent 55%),
    rgb(var(--m-surface-rgb));
  border: 1px solid rgb(var(--m-border-rgb));
  border-radius: 0;
  box-shadow: 0 18px 48px rgb(var(--m-bg-rgb) / 0.55);
  font-family: var(--font-mono);
  overflow: hidden;
}
.call-overlay:not(.call-overlay--mini) {
  inset: 0;
  width: 100%;
  height: 100dvh;
  box-sizing: border-box;
  border: none;
  border-radius: 0;
  padding: max(20px, env(safe-area-inset-top)) max(20px, env(safe-area-inset-right))
    max(24px, env(safe-area-inset-bottom)) max(20px, env(safe-area-inset-left));
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  overflow-y: auto;
}
/* Must come after the full-screen rule: the native desktop call window owns
   the visuals then, and this overlay must stay mounted (ringtone/ringback
   watchers) while being completely hidden. */
.call-overlay.call-overlay--hidden {
  display: none;
}
.call-backdrop {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background:
    radial-gradient(120% 85% at 50% 0%, rgb(var(--m-accent-rgb) / 0.16), transparent 55%),
    linear-gradient(180deg, rgb(var(--m-surface-rgb)), rgb(var(--m-bg-rgb)) 72%);
}
.call-overlay.is-incoming .call-backdrop {
  background:
    radial-gradient(120% 85% at 50% 0%, rgb(var(--m-accent-rgb) / 0.24), transparent 58%),
    linear-gradient(180deg, rgb(var(--m-surface-rgb)), rgb(var(--m-bg-rgb)) 72%);
}
.call-overlay.is-ended .call-backdrop {
  background:
    radial-gradient(120% 85% at 50% 0%, rgb(var(--m-textMuted-rgb) / 0.12), transparent 55%),
    linear-gradient(180deg, rgb(var(--m-surface-rgb)), rgb(var(--m-bg-rgb)) 72%);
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
  min-height: 30px;
}
.call-encrypted {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: var(--fs-xs);
  letter-spacing: var(--ls-wide);
  color: rgb(var(--m-textMuted-rgb));
}
.call-topbar-actions {
  display: flex;
  gap: 2px;
}
.call-icon-btn {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: rgb(var(--m-textMuted-rgb));
  cursor: pointer;
  transition:
    background 0.15s ease,
    color 0.15s ease;
}
.call-icon-btn:hover {
  color: rgb(var(--m-text-rgb));
  background: rgb(var(--m-card-rgb));
}
.call-main {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 5px;
  flex: 1;
  padding: 8px 0;
  min-height: 0;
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
  border: 1px solid rgb(var(--m-accent-rgb) / 0.28);
  opacity: 0;
  animation: call-ripple 2.8s ease-out infinite;
}
.call-ripple--two {
  animation-delay: 1.4s;
}
.call-overlay.is-ended .call-ripple {
  animation: none;
  opacity: 0;
}
.call-avatar {
  position: relative;
  display: grid;
  place-items: center;
  width: 108px;
  height: 108px;
  border-radius: 50%;
  border: 1px solid rgb(var(--m-borderStrong-rgb));
  background: linear-gradient(150deg, rgb(var(--m-accent-rgb) / 0.22), rgb(var(--m-card-rgb)) 58%);
  box-shadow:
    0 18px 48px rgb(var(--m-bg-rgb) / 0.55),
    inset 0 0 0 4px rgb(var(--m-bg-rgb) / 0.35);
  font-size: 32px;
  font-weight: 600;
  letter-spacing: var(--ls-tight);
  color: rgb(var(--m-text-rgb));
  transition: box-shadow 0.4s ease;
}
.call-avatar--mini {
  width: 38px;
  height: 38px;
  flex: 0 0 38px;
  font-size: var(--fs-md);
  box-shadow: none;
}
.call-online-dot {
  position: absolute;
  right: 0;
  bottom: 0;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: rgb(var(--m-success-rgb));
  border: 2px solid rgb(var(--m-bg-rgb));
}
.call-name {
  margin: 0;
  max-width: 100%;
  font-size: var(--fs-2xl);
  font-weight: 600;
  letter-spacing: var(--ls-tight);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.call-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 2px 0 0;
  font-size: var(--fs-xs);
  letter-spacing: var(--ls-label);
  text-transform: lowercase;
  color: rgb(var(--m-textMuted-rgb));
}
.call-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: rgb(var(--m-accent-rgb));
  box-shadow: 0 0 10px rgb(var(--m-accent-rgb) / 0.7);
}
.call-overlay.is-ended .call-status-dot {
  background: rgb(var(--m-textFaint-rgb));
  box-shadow: none;
}
.call-timer {
  margin: 2px 0 0;
  font-size: 30px;
  font-weight: 300;
  letter-spacing: var(--ls-label);
  font-variant-numeric: tabular-nums;
  color: rgb(var(--m-text-rgb));
}
.call-pills {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 6px;
  margin-top: 14px;
}
.call-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border: 1px solid rgb(var(--m-border-rgb));
  border-radius: 0;
  background: rgb(var(--m-card-rgb) / 0.5);
  font-size: var(--fs-xs);
  letter-spacing: var(--ls-label);
  text-transform: lowercase;
  color: rgb(var(--m-textMuted-rgb));
  white-space: nowrap;
}
.call-pill-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: rgb(var(--m-success-rgb));
}
.call-pill.is-poor {
  border-color: rgb(var(--m-danger-rgb) / 0.45);
  color: rgb(var(--m-danger-rgb));
}
.call-pill.is-poor .call-pill-dot {
  background: rgb(var(--m-danger-rgb));
}
.call-pill.is-fair {
  border-color: rgb(var(--m-warning-rgb) / 0.45);
  color: rgb(var(--m-warning-rgb));
}
.call-pill.is-fair .call-pill-dot {
  background: rgb(var(--m-warning-rgb));
}
.call-hint {
  margin: 10px 0 0;
  font-size: var(--fs-xs);
  color: rgb(var(--m-textFaint-rgb));
  max-width: 300px;
}
.call-controls {
  display: flex;
  justify-content: center;
  align-items: flex-start;
  gap: 34px;
  padding: 12px 0 4px;
  flex: 0 0 auto;
}
.call-action {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  border: 0;
  background: transparent;
  color: rgb(var(--m-text-rgb));
  font-family: inherit;
  cursor: pointer;
}
.call-action:disabled {
  opacity: 0.4;
  cursor: default;
}
.call-action-ring {
  display: grid;
  place-items: center;
  width: 60px;
  height: 60px;
  border-radius: 50%;
  border: 1px solid rgb(var(--m-border-rgb));
  background: rgb(var(--m-card-rgb));
  color: rgb(var(--m-text-rgb));
  transition:
    transform 0.15s ease,
    background 0.15s ease,
    border-color 0.15s ease,
    color 0.15s ease;
}
.call-action:hover:not(:disabled) .call-action-ring {
  transform: translateY(-1px);
  border-color: rgb(var(--m-borderStrong-rgb));
  background: rgb(var(--m-surface-rgb));
}
.call-action.is-on .call-action-ring {
  color: rgb(var(--m-accent-rgb));
  border-color: rgb(var(--m-accent-rgb) / 0.6);
  background: rgb(var(--m-accent-rgb) / 0.12);
}
.call-action-label {
  font-size: var(--fs-xs);
  letter-spacing: var(--ls-label);
  text-transform: lowercase;
  color: rgb(var(--m-textMuted-rgb));
}
.call-action--accept .call-action-ring {
  width: 70px;
  height: 70px;
  border-color: rgb(var(--m-accent-rgb) / 0.7);
  background: rgb(var(--m-accent-rgb));
  color: rgb(var(--m-bg-rgb));
  box-shadow: 0 0 26px rgb(var(--m-accent-rgb) / 0.32);
}
.call-action--accept:hover:not(:disabled) .call-action-ring {
  background: rgb(var(--m-accent-rgb));
  color: rgb(var(--m-bg-rgb));
}
.call-action--danger .call-action-ring,
.call-action--end .call-action-ring {
  border-color: rgb(var(--m-danger-rgb) / 0.55);
  background: rgb(var(--m-danger-rgb) / 0.16);
  color: rgb(var(--m-danger-rgb));
}
.call-action--danger .call-action-ring {
  width: 70px;
  height: 70px;
}
.call-action--danger:hover:not(:disabled) .call-action-ring,
.call-action--end:hover:not(:disabled) .call-action-ring {
  background: rgb(var(--m-danger-rgb) / 0.26);
  border-color: rgb(var(--m-danger-rgb));
}
.call-overlay--mini {
  border-radius: 0;
  padding: 8px 10px 10px;
  right: max(16px, env(safe-area-inset-right));
  width: min(300px, calc(100vw - 32px));
}
.call-overlay--mini .call-topbar {
  min-height: 22px;
}
.call-mini-row {
  display: flex;
  align-items: center;
  gap: 10px;
}
.call-mini-info {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  gap: 1px;
  font-size: var(--fs-xs);
  color: rgb(var(--m-textMuted-rgb));
}
.call-mini-info strong {
  font-size: var(--fs-sm);
  color: rgb(var(--m-text-rgb));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.call-mini-end {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: 1px solid rgb(var(--m-danger-rgb) / 0.55);
  background: rgb(var(--m-danger-rgb) / 0.16);
  color: rgb(var(--m-danger-rgb));
  cursor: pointer;
}
@keyframes call-ripple {
  0% {
    transform: scale(0.84);
    opacity: 0.7;
  }
  100% {
    transform: scale(1.22);
    opacity: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .call-ripple {
    animation: none;
  }
}
</style>
