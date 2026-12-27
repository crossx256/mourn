<template>
  <div class="chat-call-line">
    <button
      type="button"
      class="chat-call-row"
      :class="{ 'is-missed': missed }"
      :disabled="disabled"
      :aria-label="`${label}, call again`"
      @click="emit('call-back')"
    >
      <q-icon :name="icon" size="14px" />
      <span>{{ label }}</span>
      <span class="chat-call-row__time">{{ time }}</span>
    </button>
    <q-menu context-menu>
      <q-list>
        <q-item v-close-popup clickable :disable="disabled" @click="emit('call-back')">
          <q-item-section>call again</q-item-section>
        </q-item>
        <q-item v-close-popup clickable @click="emit('remove')">
          <q-item-section>delete from my log</q-item-section>
        </q-item>
      </q-list>
    </q-menu>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useAuthStore } from 'src/stores/auth';
import type { ServerCall } from 'src/calls/types';
import { callDuration, historyStatus, isMissedCall } from 'src/components/calls/presentation';

const props = defineProps<{
  call: ServerCall;
  time: string;
  callable: boolean;
  disabled?: boolean;
}>();
const emit = defineEmits<{ (event: 'call-back'): void; (event: 'remove'): void }>();

const auth = useAuthStore();
const myId = computed(() => auth.user?.id ?? '');
const incoming = computed(() => props.call.callerId !== myId.value);
const missed = computed(() => isMissedCall(props.call, myId.value));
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
const disabled = computed(() => !props.callable || props.disabled === true);
</script>

<style scoped>
.chat-call-line {
  align-self: center;
  margin: var(--sp-2) auto;
}
.chat-call-row {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-2);
  min-height: var(--ctl-h-sm);
  padding: 0 var(--sp-3);
  border: 1px solid var(--dash-border);
  border-radius: var(--m-radius-control);
  background: var(--dash-panel);
  color: var(--dash-muted);
  font-size: var(--fs-xs);
  text-align: left;
  text-transform: lowercase;
  cursor: pointer;
}
.chat-call-row:hover:not(:disabled) {
  border-color: var(--dash-border-hover);
  color: var(--dash-text);
}
/* Only the redial is off, the entry itself is still worth reading. */
.chat-call-row:disabled {
  opacity: 1 !important;
  cursor: default !important;
}
.chat-call-row__time {
  margin-left: var(--sp-2);
  white-space: nowrap;
  color: var(--dash-muted);
}
.chat-call-row.is-missed {
  color: var(--dash-error);
}
</style>
