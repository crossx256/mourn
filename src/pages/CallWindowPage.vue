<template>
  <div
    class="callwin"
    :class="{
      'callwin--compact': compact,
      'callwin--incoming': snapshot?.phase === 'RINGING',
      'callwin--ended': snapshot?.phase === 'ENDED',
    }"
  >
    <header class="callwin-bar" data-tauri-drag-region>
      <span class="callwin-secure" data-tauri-drag-region>
        <q-icon name="sym_o_lock" size="11px" />
        <span>encrypted</span>
      </span>
      <div class="callwin-bar-actions">
        <button
          v-if="snapshot"
          type="button"
          class="callwin-icon-btn"
          :aria-label="compact ? 'Expand call window' : 'Minimize call window'"
          @click="toggleCompact"
        >
          <q-icon :name="compact ? 'open_in_full' : 'minimize'" size="14px" />
        </button>
        <button
          type="button"
          class="callwin-icon-btn callwin-icon-btn--close"
          aria-label="Close call window"
          @click="dismiss"
        >
          <q-icon name="close" size="14px" />
        </button>
      </div>
    </header>

    <div v-if="!snapshot" class="callwin-loading">
      <q-spinner size="22px" />
    </div>

    <template v-else-if="compact">
      <div class="callwin-mini">
        <span class="callwin-avatar callwin-avatar--mini" aria-hidden="true">
          <img v-if="snapshot.avatarUrl" :src="snapshot.avatarUrl" alt="" />
          <span v-else>{{ snapshot.initials }}</span>
          <i class="callwin-online-dot" />
        </span>
        <div class="callwin-mini-copy">
          <strong>{{ snapshot.peerName }}</strong>
          <span
            >{{ status
            }}<template v-if="snapshot.phase === 'ACTIVE'"> · {{ elapsed }}</template></span
          >
        </div>
        <button
          type="button"
          class="callwin-mini-end"
          :aria-label="snapshot.phase === 'RINGING' ? 'Decline call' : 'End call'"
          @click="send(snapshot.phase === 'RINGING' ? 'decline' : 'hangup')"
        >
          <q-icon name="call_end" size="16px" />
        </button>
      </div>
    </template>

    <template v-else>
      <main class="callwin-stage">
        <div class="callwin-avatar-wrap">
          <span class="callwin-pulse callwin-pulse--a" aria-hidden="true" />
          <span class="callwin-pulse callwin-pulse--b" aria-hidden="true" />
          <div class="callwin-avatar" aria-hidden="true">
            <img v-if="snapshot.avatarUrl" :src="snapshot.avatarUrl" alt="" />
            <span v-else>{{ snapshot.initials }}</span>
          </div>
        </div>

        <h2 class="callwin-name">{{ snapshot.peerName }}</h2>
        <p class="callwin-status" aria-live="polite">
          <span class="callwin-status-dot" aria-hidden="true" />
          {{ status }}
        </p>
        <p v-if="snapshot.phase === 'ACTIVE'" class="callwin-timer">{{ elapsed }}</p>

        <div class="callwin-pills">
          <span class="callwin-pill">
            <q-icon name="sym_o_lock" size="11px" />
            {{ snapshot.sessionRelay ? 'Relay · IP hidden' : 'E2E encrypted' }}
          </span>
          <span
            v-if="snapshot.qualityBucket && snapshot.phase !== 'ENDED'"
            class="callwin-pill"
            :class="`is-${snapshot.qualityBucket}`"
          >
            <i class="callwin-pill-dot" />
            {{ snapshot.qualityBucket }}
            <template v-if="snapshot.relayed === true"> · relay</template>
            <template v-else-if="snapshot.phase === 'ACTIVE' && snapshot.relayed === false">
              · direct</template
            >
          </span>
        </div>
      </main>

      <footer class="callwin-dock">
        <template v-if="snapshot.phase === 'RINGING'">
          <button
            type="button"
            class="callwin-action callwin-action--danger"
            aria-label="Decline call"
            @click="send('decline')"
          >
            <span class="callwin-action-ring"><q-icon name="call_end" size="24px" /></span>
            <span class="callwin-action-label">decline</span>
          </button>
          <button
            type="button"
            class="callwin-action callwin-action--accept"
            aria-label="Accept call"
            @click="send('accept')"
          >
            <span class="callwin-action-ring"><q-icon name="call" size="24px" /></span>
            <span class="callwin-action-label">accept</span>
          </button>
        </template>
        <template v-else-if="snapshot.phase === 'ENDED'">
          <div class="callwin-ended">
            <q-icon name="call_end" size="18px" />
            <span>call ended</span>
          </div>
        </template>
        <template v-else>
          <button
            type="button"
            class="callwin-action"
            :class="{ 'is-on': snapshot.muted }"
            :aria-label="snapshot.muted ? 'Unmute' : 'Mute'"
            :aria-pressed="snapshot.muted"
            :disabled="!mediaReady"
            @click="send('mute')"
          >
            <span class="callwin-action-ring">
              <q-icon :name="snapshot.muted ? 'mic_off' : 'mic'" size="21px" />
            </span>
            <span class="callwin-action-label">{{ snapshot.muted ? 'Unmute' : 'Mute' }}</span>
          </button>
          <button
            type="button"
            class="callwin-action callwin-action--end"
            aria-label="End call"
            @click="send('hangup')"
          >
            <span class="callwin-action-ring"><q-icon name="call_end" size="24px" /></span>
            <span class="callwin-action-label">end</span>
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
const mediaReady = computed(() =>
  Boolean(snapshot.value && ['CONNECTING', 'ACTIVE', 'RESTARTING'].includes(snapshot.value.phase)),
);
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
    const initial = await invokeFn<DesktopCallSnapshot | null>('get_call_window_state').catch(
      () => null,
    );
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
    radial-gradient(120% 85% at 50% 0%, rgb(var(--m-accent-rgb) / 0.16), transparent 55%),
    linear-gradient(180deg, rgb(var(--m-surface-rgb)), rgb(var(--m-bg-rgb)) 72%);
  border: 1px solid rgb(var(--m-border-rgb));
  font-family: var(--font-mono);
  user-select: none;
}
.callwin--incoming {
  background:
    radial-gradient(120% 85% at 50% 0%, rgb(var(--m-accent-rgb) / 0.24), transparent 58%),
    linear-gradient(180deg, rgb(var(--m-surface-rgb)), rgb(var(--m-bg-rgb)) 72%);
}
.callwin--ended {
  background:
    radial-gradient(120% 85% at 50% 0%, rgb(var(--m-textMuted-rgb) / 0.12), transparent 55%),
    linear-gradient(180deg, rgb(var(--m-surface-rgb)), rgb(var(--m-bg-rgb)) 72%);
}
.callwin-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 38px;
  padding: 0 10px 0 14px;
  flex: 0 0 auto;
}
.callwin-secure {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: var(--fs-xs);
  letter-spacing: var(--ls-wide);
  color: rgb(var(--m-textMuted-rgb));
}
.callwin-bar-actions {
  display: flex;
  align-items: center;
  gap: 2px;
}
.callwin-icon-btn {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: rgb(var(--m-textMuted-rgb));
  cursor: pointer;
  transition:
    background 0.15s ease,
    color 0.15s ease;
}
.callwin-icon-btn:hover {
  color: rgb(var(--m-text-rgb));
  background: rgb(var(--m-card-rgb));
}
.callwin-icon-btn--close:hover {
  color: rgb(var(--m-danger-rgb));
  background: rgb(var(--m-danger-rgb) / 0.12);
}
.callwin-loading {
  flex: 1;
  display: grid;
  place-items: center;
}
.callwin-stage {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 5px;
  padding: 0 24px 8px;
  min-height: 0;
}
.callwin-avatar-wrap {
  position: relative;
  display: grid;
  place-items: center;
  width: 148px;
  height: 148px;
  margin-bottom: 14px;
}
.callwin-pulse {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  border: 1px solid rgb(var(--m-accent-rgb) / 0.28);
  opacity: 0;
  animation: callwin-pulse 2.8s ease-out infinite;
}
.callwin-pulse--b {
  animation-delay: 1.4s;
}
.callwin--ended .callwin-pulse {
  animation: none;
  opacity: 0;
}
.callwin-avatar {
  position: relative;
  display: grid;
  place-items: center;
  width: 108px;
  height: 108px;
  border-radius: 50%;
  border: 1px solid rgb(var(--m-borderStrong-rgb));
  background: linear-gradient(150deg, rgb(var(--m-accent-rgb) / 0.22), rgb(var(--m-card-rgb)) 58%);
  box-shadow:
    0 18px 48px rgb(var(--m-bg-rgb) / 0.65),
    inset 0 0 0 4px rgb(var(--m-bg-rgb) / 0.35);
  overflow: hidden;
  font-size: 32px;
  font-weight: 600;
  letter-spacing: var(--ls-tight);
  transition: box-shadow 0.4s ease;
}
.callwin-avatar img,
.callwin-avatar--mini img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.callwin-name {
  margin: 0;
  max-width: 100%;
  font-size: var(--fs-2xl);
  font-weight: 600;
  letter-spacing: var(--ls-tight);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.callwin-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 2px 0 0;
  font-size: var(--fs-xs);
  letter-spacing: var(--ls-label);
  text-transform: lowercase;
  color: rgb(var(--m-textMuted-rgb));
}
.callwin-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: rgb(var(--m-accent-rgb));
  box-shadow: 0 0 10px rgb(var(--m-accent-rgb) / 0.7);
}
.callwin--ended .callwin-status-dot {
  background: rgb(var(--m-textFaint-rgb));
  box-shadow: none;
}
.callwin-timer {
  margin: 2px 0 0;
  font-size: 30px;
  font-weight: 300;
  letter-spacing: var(--ls-label);
  font-variant-numeric: tabular-nums;
  color: rgb(var(--m-text-rgb));
}
.callwin-pills {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 6px;
  margin-top: 14px;
}
.callwin-pill {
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
.callwin-pill-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: rgb(var(--m-success-rgb));
}
.callwin-pill.is-poor {
  border-color: rgb(var(--m-danger-rgb) / 0.45);
  color: rgb(var(--m-danger-rgb));
}
.callwin-pill.is-poor .callwin-pill-dot {
  background: rgb(var(--m-danger-rgb));
}
.callwin-pill.is-fair {
  border-color: rgb(var(--m-warning-rgb) / 0.45);
  color: rgb(var(--m-warning-rgb));
}
.callwin-pill.is-fair .callwin-pill-dot {
  background: rgb(var(--m-warning-rgb));
}
.callwin-dock {
  display: flex;
  align-items: flex-start;
  justify-content: center;
  gap: 34px;
  padding: 12px 20px 24px;
  flex: 0 0 auto;
}
.callwin-action {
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
.callwin-action:disabled {
  opacity: 0.4;
  cursor: default;
}
.callwin-action-ring {
  display: grid;
  place-items: center;
  width: 58px;
  height: 58px;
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
.callwin-action:hover:not(:disabled) .callwin-action-ring {
  transform: translateY(-1px);
  border-color: rgb(var(--m-borderStrong-rgb));
  background: rgb(var(--m-surface-rgb));
}
.callwin-action.is-on .callwin-action-ring {
  color: rgb(var(--m-accent-rgb));
  border-color: rgb(var(--m-accent-rgb) / 0.6);
  background: rgb(var(--m-accent-rgb) / 0.12);
}
.callwin-action-label {
  font-size: var(--fs-xs);
  letter-spacing: var(--ls-label);
  text-transform: lowercase;
  color: rgb(var(--m-textMuted-rgb));
}
.callwin-action--accept .callwin-action-ring {
  width: 68px;
  height: 68px;
  border-color: rgb(var(--m-accent-rgb) / 0.7);
  background: rgb(var(--m-accent-rgb));
  color: rgb(var(--m-bg-rgb));
  box-shadow: 0 0 26px rgb(var(--m-accent-rgb) / 0.32);
}
.callwin-action--accept:hover:not(:disabled) .callwin-action-ring {
  background: rgb(var(--m-accent-rgb));
  color: rgb(var(--m-bg-rgb));
}
.callwin-action--danger .callwin-action-ring,
.callwin-action--end .callwin-action-ring {
  border-color: rgb(var(--m-danger-rgb) / 0.55);
  background: rgb(var(--m-danger-rgb) / 0.16);
  color: rgb(var(--m-danger-rgb));
}
.callwin-action--danger .callwin-action-ring {
  width: 68px;
  height: 68px;
}
.callwin-action--danger:hover:not(:disabled) .callwin-action-ring,
.callwin-action--end:hover:not(:disabled) .callwin-action-ring {
  background: rgb(var(--m-danger-rgb) / 0.26);
  border-color: rgb(var(--m-danger-rgb));
}
.callwin-ended {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 10px 16px;
  border: 1px solid rgb(var(--m-border-rgb));
  border-radius: 0;
  font-size: var(--fs-xs);
  letter-spacing: var(--ls-label);
  text-transform: lowercase;
  color: rgb(var(--m-textMuted-rgb));
}
.callwin-mini {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 4px 12px 12px;
}
.callwin-avatar--mini {
  position: relative;
  width: 38px;
  height: 38px;
  flex: 0 0 38px;
  font-size: var(--fs-md);
}
.callwin-online-dot {
  position: absolute;
  right: 0;
  bottom: 0;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: rgb(var(--m-success-rgb));
  border: 2px solid rgb(var(--m-bg-rgb));
}
.callwin-mini-copy {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  gap: 1px;
  font-size: var(--fs-xs);
  color: rgb(var(--m-textMuted-rgb));
}
.callwin-mini-copy strong {
  font-size: var(--fs-sm);
  color: rgb(var(--m-text-rgb));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.callwin-mini-end {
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
@keyframes callwin-pulse {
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
  .callwin-pulse {
    animation: none;
  }
}
</style>
