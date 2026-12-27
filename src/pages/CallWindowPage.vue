<template>
  <div class="call-window">
    <q-spinner v-if="!snapshot" size="22px" class="call-window__loading" />
    <CallPanel
      v-else
      :view="snapshot"
      :compact="compact"
      can-compact
      windowed
      @command="send"
      @compact="setCompact"
      @dismiss="dismiss"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import type { DesktopCallSnapshot, CallWindowCommand } from 'src/calls/desktopWindow';
import CallPanel from 'src/components/calls/CallPanel.vue';
import { applyAppearance } from 'src/theme/apply';

type InvokeFn = <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

const snapshot = ref<DesktopCallSnapshot | null>(null);
const compact = ref(false);
let invokeFn: InvokeFn | null = null;
let unlisteners: Array<() => void> = [];

function adoptSnapshot(next: DesktopCallSnapshot | null) {
  if (next?.appearance) applyAppearance(next.appearance);
  snapshot.value = next;
}

const live = computed(
  () => snapshot.value !== null && !['IDLE', 'ENDED'].includes(snapshot.value.phase),
);

// The window is hidden between calls, not destroyed, so mounting happens once
// per app session. Each new call has to report ready again, at full size.
watch(live, (isLive, wasLive) => {
  if (!isLive || wasLive) return;
  if (compact.value) void setCompact(false);
  void invokeFn?.('call_window_ready').catch(() => {});
});

function send(action: CallWindowCommand) {
  void invokeFn?.('call_window_command', { action }).catch(() => {});
}
function dismiss() {
  void invokeFn?.('call_window_dismiss').catch(() => {});
}
async function setCompact(value: boolean) {
  compact.value = value;
  await invokeFn?.('set_call_window_compact', { compact: value }).catch(() => {});
}

onMounted(async () => {
  try {
    const [{ invoke }, event] = await Promise.all([
      import('@tauri-apps/api/core'),
      import('@tauri-apps/api/event'),
    ]);
    invokeFn = invoke as InvokeFn;
    unlisteners = [
      await event.listen<DesktopCallSnapshot>('call-window-state', (payload) => {
        if (payload.payload) adoptSnapshot(payload.payload);
      }),
      // Alt+F4 and friends: shrink a live call, close a finished one.
      await event.listen('call-window-close-requested', () => {
        if (live.value) void setCompact(true);
        else dismiss();
      }),
    ];
    const initial = await invokeFn<DesktopCallSnapshot | null>('get_call_window_state').catch(
      () => null,
    );
    if (initial) adoptSnapshot(initial);
    await invokeFn('call_window_ready').catch(() => {});
  } catch (err) {
    console.warn('[CallWindow] Failed to bind call window bridge', err);
  }
});

onUnmounted(() => {
  unlisteners.splice(0).forEach((stop) => stop());
});
</script>

<style scoped>
.call-window {
  position: fixed;
  inset: 0;
  display: flex;
  box-sizing: border-box;
  overflow: hidden;
  border: 1px solid var(--dash-border-hover);
  border-radius: var(--m-radius-panel);
  background: rgb(var(--m-bg-rgb));
}
.call-window__loading {
  margin: auto;
  color: var(--dash-muted);
}
</style>
