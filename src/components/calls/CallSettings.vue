<template>
  <section aria-label="Call settings">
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
    <p class="m-hint">
      calls are never recorded. history stays on your account until you delete it.
    </p>
  </section>
</template>

<script setup lang="ts">
import { useCallsStore } from 'src/stores/calls';
const calls = useCallsStore();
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
</style>
