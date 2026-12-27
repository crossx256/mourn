<template>
  <section aria-label="Call settings">
    <p v-if="!calls.supported" class="m-note" role="status">
      {{ supportMessage(calls.supportCode) }}
    </p>
    <div class="m-setting">
      <div class="m-setting__text">
        always relay calls
        <small>hides your ip address from your contact</small>
      </div>
      <q-toggle
        dense
        :model-value="calls.alwaysRelay"
        aria-label="Always relay calls"
        @update:model-value="calls.setAlwaysRelay(Boolean($event))"
      />
    </div>
    <div class="m-setting">
      <div class="m-setting__text">ringtone</div>
      <q-select
        :model-value="calls.ringtone"
        :options="ringtoneOptions"
        emit-value
        map-options
        dense
        outlined
        class="call-settings__select"
        aria-label="Call ringtone"
        @update:model-value="calls.setRingtone($event)"
      />
    </div>
    <div class="m-setting">
      <div class="m-setting__text">vibrate</div>
      <q-toggle
        dense
        :model-value="calls.vibrate"
        aria-label="Vibrate for calls"
        @update:model-value="calls.setVibrate(Boolean($event))"
      />
    </div>
    <div class="m-setting">
      <div class="m-setting__text">microphone</div>
      <q-select
        :model-value="calls.micDeviceId"
        :options="[{ label: 'system default', value: '' }, ...(calls.microphones || [])]"
        :disable="calls.busy"
        :loading="calls.microphoneLoading"
        emit-value
        map-options
        dense
        outlined
        class="call-settings__select"
        aria-label="Call microphone"
        @popup-show="calls.loadMicrophones()"
        @update:model-value="calls.setMicrophone($event)"
      />
    </div>
    <p v-if="calls.microphoneError" role="status" class="m-error">{{ calls.microphoneError }}</p>
    <div class="m-setting">
      <div class="m-setting__text">call log</div>
      <button type="button" class="m-btn m-btn--sm" :disabled="clearing" @click="confirmClear">
        clear
      </button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { useQuasar } from 'quasar';
import { useCallsStore } from 'src/stores/calls';
import { supportMessage } from 'src/components/calls/presentation';
const calls = useCallsStore();
const q = useQuasar();
const clearing = ref(false);
function confirmClear() {
  q.dialog({
    title: 'clear call log?',
    message: 'removed from your account on all devices. your contacts keep theirs.',
    cancel: true,
    persistent: true,
  }).onOk(() => {
    if (clearing.value) return;
    clearing.value = true;
    void calls.clearHistory().finally(() => {
      clearing.value = false;
    });
  });
}
const ringtoneOptions = [
  { label: 'default', value: 'system' },
  { label: 'silent', value: 'silent' },
];
</script>

<style scoped>
.call-settings__select {
  width: 200px;
  max-width: 55%;
}
.call-settings__select :deep(.q-field__control) {
  border-radius: var(--m-radius-control);
}
</style>
