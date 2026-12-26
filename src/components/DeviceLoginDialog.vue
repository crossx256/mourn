<template>
  <q-dialog
    v-for="alert in securityStore.pendingLoginAlerts"
    :key="alert.sessionId"
    :model-value="true"
    persistent
  >
    <DialogCard title="new login detected" hide-close>
      <p>if this was not you, log the device out.</p>
      <dl class="m-facts">
        <dt>device</dt>
        <dd>{{ alert.deviceName || 'unknown' }}</dd>
        <template v-if="alert.createdAt">
          <dt>time</dt>
          <dd>{{ formatTime(alert.createdAt) }}</dd>
        </template>
        <template v-if="alert.ipHash">
          <dt>network id</dt>
          <dd>{{ alert.ipHash.slice(0, 8) }}</dd>
        </template>
      </dl>
      <template #actions>
        <button
          type="button"
          class="m-btn"
          :disabled="securityStore.loadingSessionId === alert.sessionId"
          @click="trust(alert)"
        >
          it was me
        </button>
        <button
          type="button"
          class="m-btn m-btn--primary"
          :disabled="securityStore.loadingSessionId === alert.sessionId"
          @click="revoke(alert)"
        >
          log out device
        </button>
      </template>
    </DialogCard>
  </q-dialog>
</template>

<script setup lang="ts">
import DialogCard from 'src/components/DialogCard.vue';
import { useQuasar } from 'quasar';
import { useSecurityStore, type AccountLoginAlert } from 'src/stores/security';

const $q = useQuasar();
const securityStore = useSecurityStore();

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

async function revoke(alert: AccountLoginAlert) {
  securityStore.loadingSessionId = alert.sessionId;
  try {
    await securityStore.revokeRemoteSession(alert.sessionId);
    $q.notify({ type: 'positive', message: 'device logged out', timeout: 2500 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'failed to log out device';
    $q.notify({ type: 'negative', message: msg, timeout: 3000 });
  } finally {
    securityStore.loadingSessionId = null;
  }
}

async function trust(alert: AccountLoginAlert) {
  securityStore.loadingSessionId = alert.sessionId;
  try {
    await securityStore.markSessionSafe(alert.sessionId, alert.identityPub);
    $q.notify({
      type: 'positive',
      message: 'device marked safe',
      timeout: 3500,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'failed to mark device safe';
    $q.notify({ type: 'negative', message: msg, timeout: 3000 });
  } finally {
    securityStore.loadingSessionId = null;
  }
}
</script>
