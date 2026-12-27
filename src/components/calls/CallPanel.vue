<template>
  <div
    class="call-panel"
    :class="{ 'call-panel--compact': compact, 'is-ended': ended }"
    :data-tauri-drag-region="drag"
  >
    <header v-if="!compact" class="call-panel__bar" :data-tauri-drag-region="drag">
      <span class="call-panel__route" :data-tauri-drag-region="drag">
        <q-icon name="sym_o_lock" size="12px" />
        {{ view.sessionRelay || view.relayed ? 'relayed' : 'encrypted' }}
      </span>
      <button
        v-if="ended"
        type="button"
        class="call-panel__icon"
        aria-label="Dismiss call result"
        @click="emit('dismiss')"
      >
        <q-icon name="close" size="16px" />
      </button>
      <button
        v-else-if="canCompact"
        type="button"
        class="call-panel__icon"
        aria-label="Minimize call"
        @click="emit('compact', true)"
      >
        <q-icon name="minimize" size="16px" />
      </button>
    </header>

    <div class="call-panel__peer" :data-tauri-drag-region="drag">
      <div class="call-panel__avatar" :style="levelStyle" aria-hidden="true">
        <img v-if="view.avatarUrl" :src="view.avatarUrl" alt="" draggable="false" />
        <span v-else>{{ view.initials }}</span>
      </div>
      <div class="call-panel__copy" :data-tauri-drag-region="drag">
        <strong class="call-panel__name" :data-tauri-drag-region="drag">{{ view.peerName }}</strong>
        <span
          class="call-panel__status"
          :class="{ 'is-error': Boolean(view.error) }"
          aria-live="polite"
          :data-tauri-drag-region="drag"
          >{{ status }}</span
        >
        <span v-if="weak" class="call-panel__weak">weak connection</span>
      </div>
    </div>

    <div v-if="!ended || redial" class="call-panel__actions">
      <template v-if="view.phase === 'RINGING'">
        <button
          type="button"
          class="call-panel__action is-danger"
          aria-label="Decline call"
          @click="emit('command', 'decline')"
        >
          <span class="call-panel__key"><q-icon name="call_end" size="22px" /></span>
          <span class="call-panel__label">decline</span>
        </button>
        <button
          type="button"
          class="call-panel__action is-accept"
          aria-label="Accept call"
          @click="emit('command', 'accept')"
        >
          <span class="call-panel__key"><q-icon name="call" size="22px" /></span>
          <span class="call-panel__label">accept</span>
        </button>
      </template>
      <button
        v-else-if="ended"
        type="button"
        class="call-panel__action is-accept"
        aria-label="Call again"
        @click="emit('redial')"
      >
        <span class="call-panel__key"><q-icon name="call" size="22px" /></span>
        <span class="call-panel__label">call again</span>
      </button>
      <template v-else>
        <button
          type="button"
          class="call-panel__action"
          :class="{ 'is-on': view.muted }"
          :aria-label="view.muted ? 'Unmute' : 'Mute'"
          :aria-pressed="view.muted"
          :disabled="!mediaReady"
          @click="emit('command', 'mute')"
        >
          <span class="call-panel__key">
            <q-icon :name="view.muted ? 'mic_off' : 'mic'" size="22px" />
          </span>
          <span class="call-panel__label">{{ view.muted ? 'unmute' : 'mute' }}</span>
        </button>
        <button
          v-if="view.android"
          type="button"
          class="call-panel__action"
          :class="{ 'is-on': view.speaker }"
          aria-label="Speaker"
          :aria-pressed="view.speaker"
          @click="emit('command', 'speaker')"
        >
          <span class="call-panel__key"><q-icon name="volume_up" size="22px" /></span>
          <span class="call-panel__label">speaker</span>
        </button>
        <button
          type="button"
          class="call-panel__action is-danger"
          aria-label="End call"
          @click="emit('command', 'hangup')"
        >
          <span class="call-panel__key"><q-icon name="call_end" size="22px" /></span>
          <span class="call-panel__label">end</span>
        </button>
      </template>
    </div>

    <button
      v-if="compact"
      type="button"
      class="call-panel__icon"
      :aria-label="ended ? 'Dismiss call result' : 'Expand call'"
      @click="ended ? emit('dismiss') : emit('compact', false)"
    >
      <q-icon :name="ended ? 'close' : 'open_in_full'" size="16px" />
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import type { CallWindowCommand, DesktopCallSnapshot } from 'src/calls/desktopWindow';
import { callDuration, callStatusLabel } from 'src/components/calls/presentation';

/**
 * The one call screen. The in-app overlay and the separate desktop window both
 * render this from the same snapshot, so they cannot drift apart.
 */
const props = defineProps<{
  view: DesktopCallSnapshot;
  compact?: boolean;
  canCompact?: boolean;
  redial?: boolean;
  windowed?: boolean;
}>();
const emit = defineEmits<{
  (event: 'command', command: CallWindowCommand): void;
  (event: 'compact', compact: boolean): void;
  (event: 'dismiss'): void;
  (event: 'redial'): void;
}>();

const drag = computed(() => (props.windowed ? '' : undefined));
const ended = computed(() => props.view.phase === 'ENDED');
const mediaReady = computed(() =>
  ['CONNECTING', 'ACTIVE', 'RESTARTING'].includes(props.view.phase),
);
const weak = computed(() => props.view.phase === 'ACTIVE' && props.view.qualityBucket === 'poor');

const now = ref(Date.now());
let ticker: ReturnType<typeof setInterval> | null = null;
function stopTicker() {
  if (ticker) clearInterval(ticker);
  ticker = null;
}
watch(
  () => props.view.phase,
  (phase) => {
    stopTicker();
    if (phase !== 'ACTIVE') return;
    now.value = Date.now();
    ticker = setInterval(() => {
      now.value = Date.now();
    }, 1000);
  },
  { immediate: true },
);
onUnmounted(stopTicker);

const status = computed(() => {
  const view = props.view;
  if (view.phase === 'ACTIVE' && !view.error)
    return callDuration({ answeredAt: view.answeredAt, endedAt: null }, now.value);
  return callStatusLabel(view.phase, view.reason, view.incoming, view.error);
});

/** The frame around the picture thickens while the other person talks. */
const levelStyle = computed(() => {
  const level = props.view.phase === 'ACTIVE' ? Math.max(0, Math.min(1, props.view.level)) : 0;
  return { outlineWidth: `${Math.round(level * 8)}px` };
});
</script>

<style scoped>
.call-panel {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  box-sizing: border-box;
  color: var(--dash-text);
  font-family: var(--font-mono);
  user-select: none;
}
.call-panel__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex: none;
  min-height: var(--ctl-h);
  padding: var(--sp-2) var(--sp-2) 0 var(--sp-4);
}
.call-panel__route {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-1);
  color: var(--dash-muted);
  font-size: var(--fs-xs);
}
.call-panel__icon {
  display: grid;
  place-items: center;
  flex: none;
  width: var(--ctl-h-sm);
  height: var(--ctl-h-sm);
  padding: 0;
  border: 0;
  border-radius: var(--m-radius-control);
  background: transparent;
  color: var(--dash-muted);
  cursor: pointer;
}
.call-panel__icon:hover {
  color: var(--dash-text);
}
.call-panel__peer {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--sp-5);
  min-height: 0;
  padding: var(--sp-4) var(--sp-5);
  text-align: center;
}
.call-panel__avatar {
  display: grid;
  place-items: center;
  flex: none;
  width: 112px;
  height: 112px;
  border: 1px solid var(--dash-border-hover);
  border-radius: var(--m-radius-panel);
  outline: 0 solid rgb(var(--m-accent-rgb) / 0.5);
  background: var(--dash-panel);
  font-size: var(--fs-3xl);
  font-weight: 600;
  transition: outline-width 0.2s ease;
}
.call-panel__avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.call-panel__copy {
  display: flex;
  flex-direction: column;
  gap: var(--sp-1);
  min-width: 0;
  max-width: 100%;
}
.call-panel__name {
  overflow: hidden;
  font-size: var(--fs-2xl);
  font-weight: 600;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.call-panel__status {
  color: var(--dash-muted);
  font-size: var(--fs-md);
  font-variant-numeric: tabular-nums;
  text-transform: lowercase;
}
.call-panel__status.is-error {
  color: var(--dash-error);
}
.call-panel__weak {
  color: rgb(var(--m-warning-rgb));
  font-size: var(--fs-xs);
}
.call-panel__actions {
  display: flex;
  flex: none;
  justify-content: center;
  gap: var(--sp-5);
  padding: var(--sp-4) var(--sp-5) var(--sp-6);
}
.call-panel__action {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--sp-2);
  min-width: 64px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--dash-text);
  cursor: pointer;
}
.call-panel__action:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.call-panel__key {
  display: grid;
  place-items: center;
  width: 56px;
  height: 56px;
  border: 1px solid var(--dash-border-hover);
  border-radius: var(--m-radius-control);
  background: var(--dash-panel);
  transition:
    background 0.15s ease,
    border-color 0.15s ease;
}
.call-panel__action:hover:not(:disabled) .call-panel__key {
  border-color: currentColor;
}
.call-panel__action.is-on .call-panel__key {
  border-color: var(--dash-text);
  background: var(--dash-text);
  color: rgb(var(--m-bg-rgb));
}
.call-panel__action.is-accept .call-panel__key {
  border-color: var(--dash-success);
  color: var(--dash-success);
}
.call-panel__action.is-danger .call-panel__key {
  border-color: var(--dash-error);
  color: var(--dash-error);
}
.call-panel__action.is-accept:hover .call-panel__key {
  background: rgb(var(--m-success-rgb) / 0.14);
}
.call-panel__action.is-danger:hover .call-panel__key {
  background: rgb(var(--m-danger-rgb) / 0.14);
}
.call-panel__label {
  color: var(--dash-muted);
  font-size: var(--fs-xs);
}

/* One row: picture, name, controls. */
.call-panel--compact {
  flex-direction: row;
  align-items: center;
  gap: var(--sp-2);
  padding: 0 var(--sp-3);
}
.call-panel--compact .call-panel__peer {
  flex-direction: row;
  justify-content: flex-start;
  gap: var(--sp-3);
  min-width: 0;
  padding: 0;
  text-align: left;
}
.call-panel--compact .call-panel__avatar {
  width: 40px;
  height: 40px;
  font-size: var(--fs-md);
}
.call-panel--compact .call-panel__copy {
  gap: 0;
}
.call-panel--compact .call-panel__name {
  font-size: var(--fs-md);
}
.call-panel--compact .call-panel__status {
  overflow: hidden;
  font-size: var(--fs-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.call-panel--compact .call-panel__weak,
.call-panel--compact .call-panel__label {
  display: none;
}
.call-panel--compact .call-panel__actions {
  gap: var(--sp-2);
  padding: 0;
}
.call-panel--compact .call-panel__action {
  min-width: 0;
}
.call-panel--compact .call-panel__key {
  width: var(--ctl-h);
  height: var(--ctl-h);
}
</style>
