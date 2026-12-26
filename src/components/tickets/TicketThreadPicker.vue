<template>
  <q-dialog :model-value="modelValue" persistent @update:model-value="onDialogToggle">
    <DialogCard title="messages to include" size="md" @close="cancel">
      <p>only the messages you check are sent with the report.</p>
      <div class="thread-picker-toolbar">
        <span class="m-hint">{{ selectedIds.length }} of {{ messages.length }} selected</span>
        <button type="button" class="m-btn m-btn--sm" @click="selectAll">all</button>
        <button type="button" class="m-btn m-btn--sm" @click="selectNone">none</button>
      </div>
      <p v-if="messages.length === 0" class="m-empty">no messages loaded</p>
      <div v-else class="m-list">
        <label v-for="message in messages" :key="message.id" class="m-row thread-picker-row">
          <q-checkbox
            :model-value="isSelected(message.id)"
            dense
            color="primary"
            @update:model-value="toggle(message.id)"
          />
          <span class="thread-picker-copy">
            <span class="m-hint"
              >{{ message.senderLabel }} · {{ formatTime(message.timestamp) }}</span
            >
            <span>{{ message.plaintext }}</span>
          </span>
        </label>
      </div>
      <template #actions>
        <button type="button" class="m-btn" @click="cancel">cancel</button>
        <button
          type="button"
          class="m-btn m-btn--primary"
          :disabled="selectedIds.length === 0"
          @click="confirm"
        >
          use {{ selectedIds.length }} message{{ selectedIds.length === 1 ? '' : 's' }}
        </button>
      </template>
    </DialogCard>
  </q-dialog>
</template>

<script setup lang="ts">
import DialogCard from 'src/components/DialogCard.vue';
import { computed, ref, watch } from 'vue';

export interface ThreadPickerMessage {
  id: string;
  plaintext: string;
  timestamp: number;
  /** Display name for the sender ("you" for the reporter's own messages). */
  senderLabel: string;
}

const props = defineProps<{
  modelValue: boolean;
  messages: ThreadPickerMessage[];
}>();

const emit = defineEmits<{
  (event: 'update:modelValue', value: boolean): void;
  /** Ids of the checked messages, in the order they were displayed. */
  (event: 'confirm', selectedIds: string[]): void;
  (event: 'cancel'): void;
}>();

// Default: everything checked (§7.3), reset each time the picker opens.
const selected = ref<string[]>([]);

watch(
  () => props.modelValue,
  (open) => {
    if (open) selected.value = props.messages.map((message) => message.id);
  },
  { immediate: true },
);

const selectedIds = computed(() => selected.value);

function isSelected(id: string): boolean {
  return selected.value.includes(id);
}

function toggle(id: string) {
  selected.value = isSelected(id)
    ? selected.value.filter((current) => current !== id)
    : [...selected.value, id];
}

function selectAll() {
  selected.value = props.messages.map((message) => message.id);
}

function selectNone() {
  selected.value = [];
}

function onDialogToggle(open: boolean) {
  if (!open) cancel();
  else emit('update:modelValue', true);
}

function cancel() {
  emit('update:modelValue', false);
  emit('cancel');
}

function confirm() {
  // Emit in display order so the delimited text reads chronologically.
  const ordered = props.messages
    .filter((message) => isSelected(message.id))
    .map((message) => message.id);
  emit('confirm', ordered);
  emit('update:modelValue', false);
}

function formatTime(timestamp: number): string {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString();
}
</script>

<style scoped>
.thread-picker-toolbar {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
}
.thread-picker-toolbar .m-hint {
  flex: 1;
}
.thread-picker-row {
  align-items: flex-start;
  padding: var(--sp-3) 0;
  cursor: pointer;
}
.thread-picker-copy {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  overflow-wrap: anywhere;
}
</style>
