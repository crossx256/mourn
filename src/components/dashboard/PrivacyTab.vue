<template>
  <div>
    <q-card flat bordered dark class="dash-card mb-5">
      <q-card-section>
        <div class="dash-section-title">messages</div>
        <div class="toggle-list">
          <label class="toggle-item">
            <input v-model="randomizeFileNames" type="checkbox" />
            <div class="toggle-switch"></div>
            <div class="toggle-info">
              <span class="toggle-label">hide file names</span>
              <span class="toggle-desc">
                new uploads are sent under a random identifier. file contents are unchanged. saved
                on this device
              </span>
            </div>
          </label>
          <label class="toggle-item">
            <input v-model="anonymousNotifications" type="checkbox" />
            <div class="toggle-switch"></div>
            <div class="toggle-info">
              <span class="toggle-label">anonymous notifications</span>
              <span class="toggle-desc">no sender name or message text</span>
            </div>
          </label>
        </div>
      </q-card-section>
    </q-card>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useQuasar } from 'quasar';
import { useDashboardStore } from 'src/stores/dashboard';

const $q = useQuasar();
const dashboardStore = useDashboardStore();

onMounted(() => {
  // The store owns persistence; hydrating here keeps a tab opened before the
  // messaging page mounted consistent with the device preference.
  dashboardStore.hydrateRandomizeFileNames();
  // Pull the persisted notification preference from the server, like the
  // watcher settings surface does, so the toggle reflects the account state.
  void dashboardStore.fetchNotificationPreferences();
});

const randomizeFileNames = computed({
  get: () => dashboardStore.randomizeFileNames,
  set: (value: boolean) => dashboardStore.setRandomizeFileNames(value),
});

const anonymousNotifications = computed({
  get: () => dashboardStore.anonymousNotifications,
  set: (value: boolean) => {
    void persistAnonymousNotifications(value);
  },
});

async function persistAnonymousNotifications(value: boolean): Promise<void> {
  const ok = await dashboardStore.setAnonymousNotifications(value);
  if (!ok) {
    $q.notify({
      type: 'negative',
      message: 'failed to update notification preference',
    });
  }
}
</script>
