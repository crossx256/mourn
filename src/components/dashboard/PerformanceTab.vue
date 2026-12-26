<template>
  <div>
    <q-card flat bordered dark class="dash-card mb-5">
      <q-card-section>
        <div class="dash-section-title">performance mode</div>
        <label class="toggle-item">
          <input v-model="performanceMode" type="checkbox" />
          <div class="toggle-switch"></div>
          <div class="toggle-info">
            <span class="toggle-label">turn off heavy animation</span>
            <span class="toggle-desc"
              >boot screens, cursor effects, graveyard intro. this device only</span
            >
          </div>
        </label>
      </q-card-section>
    </q-card>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useDevicePreferencesStore } from 'src/stores/devicePreferences';

const devicePreferencesStore = useDevicePreferencesStore();

onMounted(() => {
  devicePreferencesStore.hydrate();
});

const performanceMode = computed({
  get: () => devicePreferencesStore.performanceMode,
  set: (value: boolean) => devicePreferencesStore.setPerformanceMode(value),
});
</script>
