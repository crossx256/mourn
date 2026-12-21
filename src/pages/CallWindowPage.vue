<template>
  <div
    class="callwin"
    :class="{ 'callwin--compact': compact, 'callwin--incoming': snapshot?.phase === 'RINGING' }"
  >
    <header class="callwin-titlebar" data-tauri-drag-region>
      <span class="callwin-encrypted" data-tauri-drag-region>
        <q-icon name="sym_o_lock" size="11px" />
        ENCRYPTED
      </span>
      <div class="callwin-window-actions">
        <button
          v-if="snapshot"
          type="button"
          class="callwin-window-btn"
          :aria-label="compact ? 'Expand call window' : 'Minimize call window'"
          @click="toggleCompact"
        >
          <q-icon :name="compact ? 'open_in_full' : 'minimize'" size="14px" />
        </button>
        <button
          type="button"
          class="callwin-window-btn callwin-window-btn--close"
          aria-label="Close call window"
          @click="dismiss"
        >
          <q-icon name="close" size="14px" />
        </button>
      </div>
    </header>

    <template v-if="!snapshot">
      <div class="callwin-loading"><q-spinner size="24px" /></div>
    </template>

    <template v-else-if="compact">
      <div class="callwin-mini">
        <span class="callwin-avatar callwin-avatar--mini" aria-hidden="true">
          <img v-if="snapshot.avatarUrl" :src="snapshot.avatarUrl" alt="" />
          <span v-else>{{ snapshot.initials }}</span>
        </span>
        <div class="callwin-mini-info">
          <strong>{{ snapshot.peerName }}</strong>
          <span>{{ status }}<template v-if="snapshot.phase === 'ACTIVE'"> · {{ elapsed }}</template></span>
        </div>
        <button
          v-if="snapshot.phase === 'RINGING'"
          type="button"
          class="callwin-mini-btn"
          aria-label="Decline call"
          @click="send('decline')"
        >
          <q-icon name="call_end" size="16px" />
        </button>
        <button
          v-else
          type="button"
          class="callwin-mini-btn"
          aria-label="End call"
          @click="send('hangup')"
        >
          <q-icon name="call_end" size="16px" />
        </button>
      </div>
    </template>

    <template v-else>
      <main class="callwin-main">
        <div class="callwin-avatar-wrap">
          <span class="callwin-ripple callwin-ripple--one" aria-hidden="true" />
          <span class="callwin-ripple callwin-ripple--two" aria-hidden="true" />
          <div class="callwin-avatar" :class="{ 'is-active': snapshot.phase === 'ACTIVE' }" aria-hidden="true">
            <img v-if="snapshot.avatarUrl" :src="snapshot.avatarUrl" alt="" />
            <span v-else>{{ snapshot.initials }}</span>
          </div>
        </div>

        <h2 class="callwin-name">{{ snapshot.peerName }}</h2>
        <p class="callwin-status" aria-live="polite">
          {{ status }}<template v-if="snapshot.phase === 'ACTIVE'"> · {{ elapsed }}</template>
        </p>

        <div v-if="snapshot.phase !== 'ENDED'" class="callwin-badges">
          <span class="callwin-badge">
            <q-icon name="sym_o_lock" size="11px" />
            {{ snapshot.sessionRelay ? 'Relay only — IP hidden' : 'Direct or relay' }}
          </span>
          <span
            v-if="snapshot.qualityBucket"
            class="callwin-badge"
            :class="`is-${snapshot.qualityBucket}`"
          >
            {{ snapshot.qualityBucket }}
            <template v-if="snapshot.relayed === true"> · Relay</template>
            <template v-else-if="snapshot.phase === 'ACTIVE' && snapshot.relayed === false"> · Direct</template>
          </span>
        </div>
      </main>

      <footer class="callwin-controls">
        <template v-if="snapshot.phase === 'RINGING'">
          <button
            type="button"
            class="callwin-btn callwin-btn--decline"
            aria-label="Decline call"
            @click="send('decline')"
          >
            <q-icon name="call_end" size="26px" />
            <span>Decline</span>
          </button>
          <button
            type="button"
            class="callwin-btn callwin-btn--accept"
            aria-label="Accept call"
            @click="send('accept')"
          >
            <q-icon name="call" size="26px" />
            <span>Accept</span>
          </button>
        </template>
        <template v-else-if="snapshot.phase === 'ENDED'">
          <span class="callwin-ended-note">Call ended</span>
        </template>
        <template v-else>
          <button
            type="button"
            class="callwin-btn"
            :class="{ 'is-on': snapshot.muted }"
            :aria-label="snapshot.muted ? 'Unmute' : 'Mute'"
            :aria-pressed="snapshot.muted"
            :disabled="!['CONNECTING', 'ACTIVE', 'RESTARTING'].includes(snapshot.phase)"
            @click="send('mute')"
          >
            <q-icon :name="snapshot.muted ? 'mic_off' : 'mic'" size="22px" />
            <span>Mute</span>
          </button>
          <button
            type="button"
            class="callwin-btn callwin-btn--end"
            aria-label="End call"
            @click="send('hangup')"
          >
            <q-icon name="call_end" size="26px" />
            <span>End</span>
          </button>
        </template>
      </footer>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import type { DesktopCallSnapshot, CallWindowCommand } from 'src/calls/desktopWindow';
import { callDuration, callStatusLabel } from 'src/components/calls/presentation';

type InvokeFn = <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

const snapshot = ref<DesktopCallSnapshot | null>(null);
const compact = ref(false);
const now = ref(Date.now());
let invokeFn: InvokeFn | null = null;
let unlisten: (() => void) | null = null;
let ticker: ReturnType<typeof setInterval> | null = null;

const status = computed(() => {
  const snap = snapshot.value;
  if (!snap) return '';
  return callStatusLabel(snap.phase, snap.reason, snap.incoming, snap.error);
});
const elapsed = computed(() => {
  const snap = snapshot.value;
  if (!snap) return '0:00';
  return callDuration({ answeredAt: snap.answeredAt, endedAt: snap.endedAt }, now.value);
});

watch(
  () => snapshot.value?.phase,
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
  () => snapshot.value?.callId,
  (id, previous) => {
    if (id && previous && id !== previous && compact.value) {
      compact.value = false;
      void invokeFn?.('set_call_window_compact', { compact: false }).catch(() => {});
    }
  },
);

function send(action: CallWindowCommand) {
  void invokeFn?.('call_window_command', { action }).catch(() => {});
}
function dismiss() {
  void invokeFn?.('call_window_dismiss').catch(() => {});
}
async function toggleCompact() {
  compact.value = !compact.value;
  await invokeFn?.('set_call_window_compact', { compact: compact.value }).catch(() => {});
}

onMounted(async () => {
  try {
    const [{ invoke }, event] = await Promise.all([
      import('@tauri-apps/api/core'),
      import('@tauri-apps/api/event'),
    ]);
    invokeFn = invoke as InvokeFn;
    unlisten = await event.listen<DesktopCallSnapshot>('call-window-state', (payload) => {
      if (payload.payload) snapshot.value = payload.payload;
    });
    const initial = await invokeFn<DesktopCallSnapshot | null>('get_call_window_state').catch(() => null);
    if (initial) snapshot.value = initial;
    await invokeFn('call_window_ready').catch(() => {});
  } catch (err) {
    console.warn('[CallWindow] Failed to bind call window bridge', err);
  }
});

onUnmounted(() => {
  if (ticker) clearInterval(ticker);
  unlisten?.();
  unlisten = null;
});
</script>

<style scoped>
.callwin {
  position: fixed;
  inset: 0;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  overflow: hidden;
  color: rgb(var(--m-text-rgb));
  background:
    radial-gradient(circle at 50% 12%, rgb(var(--m-accent-rgb) / 0.16), transparent 55%),
    radial-gradient(circle at 50% 95%, rgb(var(--m-surface-rgb) / 0.9), rgb(var(--m-bg-rgb)) 75%);
  border: 1px solid rgb(var(--m-border-rgb));
  font-family: monospace;
  user-select: none;
}
.callwin--incoming {
  background:
    radial-gradient(circle at 50% 12%, rgb(var(--m-accent-rgb) / 0.26), transparent 60%),
    rgb(var(--m-bg-rgb));
}
.callwin-titlebar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px;
  border-bottom: 1px solid rgb(var(--m-border-rgb));
  flex: 0 0 auto;
}
.callwin-encrypted {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 9px;
  letter-spacing: 0.16em;
  color: rgb(var(--m-textMuted-rgb));
}
.callwin-window-actions {
  display: flex;
  gap: 4px;
}
.callwin-window-btn {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border: 0;
  background: transparent;
  color: rgb(var(--m-textMuted-rgb));
  cursor: pointer;
}
.callwin-window-btn:hover {
  color: rgb(var(--m-text-rgb));
  background: rgb(var(--m-card-rgb));
}
.callwin-window-btn--close:hover {
  color: rgb(var(--m-danger-rgb));
}
.callwin-loading {
  flex: 1;
  display: grid;
  place-items: center;
}
.callwin-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 6px;
  padding: 12px 20px;
  min-height: 0;
}
.callwin-avatar-wrap {
  position: relative;
  display: grid;
  place-items: center;
  width: 132px;
  height: 132px;
  margin-bottom: 12px;
}
.callwin-ripple {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  border: 1px solid rgb(var(--m-accent-rgb) / 0.35);
  opacity: 0;
  animation: callwin-ripple 2.6s ease-out infinite;
}
.callwin-ripple--two {
  animation-delay: 1.3s;
}
.callwin-avatar {
  display: grid;
  place-items: center;
  width: 96px;
  height: 96px;
  border-radius: 50%;
  border: 1px solid rgb(var(--m-borderStrong-rgb));
  background: rgb(var(--m-card-rgb));
  overflow: hidden;
  font-size: 28px;
  letter-spacing: 0.04em;
}
.callwin-avatar img,
.callwin-avatar--mini img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.callwin-avatar.is-active {
  box-shadow: 0 0 0 6px rgb(var(--m-accent-rgb) / 0.25);
  transition: box-shadow 0.4s ease;
}
.callwin-name {
  margin: 0;
  font-size: 20px;
  font-weight: 600;
}
.callwin-status {
  margin: 0;
  font-size: 12px;
  color: rgb(var(--m-textMuted-rgb));
}
.callwin-badges {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 6px;
  margin-top: 10px;
}
.callwin-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border: 1px solid rgb(var(--m-border-rgb));
  font-size: 10px;
  color: rgb(var(--m-textMuted-rgb));
}
.callwin-badge.is-poor {
  border-color: rgb(var(--m-danger-rgb) / 0.5);
  color: rgb(var(--m-danger-rgb));
}
.callwin-badge.is-fair {
  border-color: rgb(var(--m-warning-rgb) / 0.5);
  color: rgb(var(--m-warning-rgb));
}
.callwin-controls {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 26px;
  padding: 14px 16px 22px;
  flex: 0 0 auto;
}
.callwin-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-width: 72px;
  min-height: 72px;
  border-radius: 50%;
  border: 1px solid rgb(var(--m-border-rgb));
  background: rgb(var(--m-surface-rgb));
  color: rgb(var(--m-text-rgb));
  font-family: monospace;
  font-size: 10px;
  cursor: pointer;
}
.callwin-btn:disabled {
  opacity: 0.45;
  cursor: default;
}
.callwin-btn.is-on {
  color: rgb(var(--m-accent-rgb));
  border-color: rgb(var(--m-accent-rgb));
}
.callwin-btn--accept {
  background: rgb(var(--m-success-rgb) / 0.2);
  border-color: rgb(var(--m-success-rgb) / 0.6);
  color: rgb(var(--m-success-rgb));
}
.callwin-btn--decline,
.callwin-btn--end {
  background: rgb(var(--m-danger-rgb) / 0.2);
  border-color: rgb(var(--m-danger-rgb) / 0.6);
  color: rgb(var(--m-danger-rgb));
}
.callwin-ended-note {
  font-size: 11px;
  letter-spacing: 0.08em;
  color: rgb(var(--m-textMuted-rgb));
}
.callwin--compact {
  border-radius: 0;
}
.callwin-mini {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px 10px;
  min-height: 56px;
}
.callwin-avatar--mini {
  width: 34px;
  height: 34px;
  font-size: 12px;
  flex: 0 0 34px;
}
.callwin-mini-info {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  font-size: 11px;
}
.callwin-mini-info strong {
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.callwin-mini-info span {
  color: rgb(var(--m-textMuted-rgb));
}
.callwin-mini-btn {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  border: 1px solid rgb(var(--m-danger-rgb) / 0.6);
  background: rgb(var(--m-danger-rgb) / 0.2);
  color: rgb(var(--m-danger-rgb));
  cursor: pointer;
}
@keyframes callwin-ripple {
  0% {
    transform: scale(0.82);
    opacity: 0.7;
  }
  100% {
    transform: scale(1.25);
    opacity: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .callwin-ripple {
    animation: none;
  }
}
</style>
