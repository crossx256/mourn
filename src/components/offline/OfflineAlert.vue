<template>
  <q-dialog v-model="visible">
    <DialogCard :title="title" @close="close">
      <p>{{ message }}</p>
      <q-checkbox v-model="doNotShowAgain" dense label="do not show again" />
      <template #actions>
        <button type="button" class="m-btn m-btn--primary" @click="close">ok</button>
      </template>
    </DialogCard>
  </q-dialog>
</template>

<script setup lang="ts">
import DialogCard from 'src/components/DialogCard.vue';
import { ref, computed, watch } from 'vue';
import { isDismissed, dismissForever } from 'src/composables/useDismissable';

const props = defineProps<{
  /** Stable per-surface key used for the "do not show again" flag. */
  surface: string;
  title: string;
  message: string;
  /** True while the app is offline — gates whether the alert may appear. */
  active: boolean;
}>();
const emit = defineEmits<{ (e: 'close'): void }>();

const doNotShowAgain = ref(false);
const sessionHidden = ref(false);

// Show only when active, not forever-dismissed, and not hidden this session.
const visible = computed({
  get: () => props.active && !isDismissed(props.surface) && !sessionHidden.value,
  set: (v: boolean) => {
    if (!v) close();
  },
});

function close() {
  if (doNotShowAgain.value) {
    dismissForever(props.surface);
  }
  sessionHidden.value = true;
  emit('close');
}

// If the surface key changes (e.g. re-mount), reset the session-hidden so a new
// active period can surface the alert again.
watch(
  () => props.active,
  (active) => {
    if (!active) {
      sessionHidden.value = false;
      doNotShowAgain.value = false;
    }
  },
);
</script>
