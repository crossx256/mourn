<template>
  <button
    type="button"
    class="chat-call-row"
    :class="{ 'is-missed': missed, 'is-disabled': disabled }"
    :disabled="disabled"
    :aria-label="ariaLabel"
    @click="emit('call-back')"
  >
    <q-icon :name="icon" size="14px" />
    <span class="chat-call-row__label">{{ label }}</span>
    <span class="chat-call-row__time">{{ time }}</span>
  </button>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useAuthStore } from 'src/stores/auth';
import type { ServerCall } from 'src/calls/types';
import { callDuration, historyStatus } from 'src/components/calls/presentation';

const props = defineProps<{
  call: ServerCall;
  time: string;
  callable: boolean;
  disabled?: boolean;
}>();
const emit = defineEmits<{ (event: 'call-back'): void }>();

const auth = useAuthStore();
const myId = computed(() => auth.user?.id ?? '');
const incoming = computed(() => props.call.callerId !== myId.value);
const missed = computed(
  () => incoming.value && (props.call.state === 'MISSED' || props.call.endReason === 'timeout'),
);
const icon = computed(() => {
  if (missed.value) return 'mdi-phone-missed';
  return incoming.value ? 'mdi-phone-incoming' : 'mdi-phone-outgoing';
});
const label = computed(() => {
  if (missed.value) return 'Missed voice call';
  const base = incoming.value ? 'Incoming voice call' : 'Outgoing voice call';
  const call = props.call;
  if (call.answeredAt && call.endedAt) return `${base} · ${callDuration(call)}`;
  if (!call.endReason && call.state === 'ENDED') return base;
  return `${base} · ${historyStatus(call, incoming.value)}`;
});
const ariaLabel = computed(() => (missed.value ? 'Redial missed call' : 'Call again'));
const disabled = computed(() => !props.callable || props.disabled === true);
</script>

<style scoped>
.chat-call-row {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  align-self: center;
  margin: 6px auto;
  padding: 4px 10px;
  border: 1px solid rgb(var(--m-border-rgb));
  border-radius: 0;
  background: rgb(var(--m-surface-rgb));
  color: rgb(var(--m-textMuted-rgb));
  font-family: var(--font-mono);
  font-size: var(--fs-xs);
  letter-spacing: var(--ls-tight);
  cursor: pointer;
}
.chat-call-row:hover:not(:disabled) {
  border-color: rgb(var(--m-borderStrong-rgb));
  color: rgb(var(--m-text-rgb));
}
.chat-call-row.is-missed {
  color: rgb(var(--m-danger-rgb));
  border-color: rgb(var(--m-danger-rgb) / 0.45);
}
.chat-call-row.is-disabled {
  opacity: 0.55;
  cursor: default;
}
.chat-call-row__time {
  margin-left: 2px;
  color: rgb(var(--m-textFaint-rgb));
  font-size: var(--fs-xs);
}
</style>
