<template>
  <div>
    <!-- Level Selector -->
    <q-card flat bordered dark class="dash-card mb-5" data-field="watcher-level">
      <q-card-section>
        <div class="dash-section-title">security log storage</div>
        <div class="m-list" role="radiogroup" aria-label="security log storage">
          <button
            type="button"
            class="m-row watcher-level"
            role="radio"
            :aria-checked="watcherStore.watcherLevel === 1"
            @click="setLevel(1)"
          >
            <span class="watcher-radio" aria-hidden="true" />
            <span class="m-row__main">
              <span class="m-row__title">off</span>
              <span class="m-row__sub">no history stored</span>
            </span>
          </button>
          <button
            type="button"
            class="m-row watcher-level"
            role="radio"
            :aria-checked="watcherStore.watcherLevel === 2"
            @click="setLevel(2)"
          >
            <span class="watcher-radio" aria-hidden="true" />
            <span class="m-row__main">
              <span class="m-row__title">this device</span>
              <span class="m-row__sub">kept only on your device, desktop app</span>
            </span>
          </button>
          <button
            type="button"
            class="m-row watcher-level"
            role="radio"
            :aria-checked="watcherStore.watcherLevel === 3"
            @click="setLevel(3)"
          >
            <span class="watcher-radio" aria-hidden="true" />
            <span class="m-row__main">
              <span class="m-row__title">cloud</span>
              <span class="m-row__sub">last 50 events on our server, synced between devices</span>
            </span>
          </button>
        </div>
        <p v-if="!isTauri && watcherStore.watcherLevel === 2" class="m-note mt-3">
          this mode only records in the desktop app.
        </p>
      </q-card-section>
    </q-card>

    <!-- Alert Email -->
    <q-card flat bordered dark class="dash-card mb-5" data-field="watcher-alert-email">
      <q-card-section>
        <div class="dash-section-title">security alert email</div>

        <div class="m-stack">
          <div class="m-field">
            <label class="m-label" for="alert-email">send alerts to</label>
            <q-input
              v-model="alertEmailInput"
              for="alert-email"
              type="email"
              dense
              outlined
              square
              :placeholder="watcherStore.accountEmail || 'email@example.com'"
            />
          </div>
          <div v-if="isVerifying || watcherStore.pendingAlertEmail" class="m-field">
            <label class="m-label" for="alert-code"
              >6-digit code<template v-if="watcherStore.pendingAlertEmail">
                sent to {{ watcherStore.pendingAlertEmail }}</template
              ></label
            >
            <q-input
              v-model="verificationCode"
              for="alert-code"
              dense
              outlined
              square
              maxlength="6"
              inputmode="numeric"
              autocomplete="one-time-code"
            />
          </div>
          <div v-else class="m-field">
            <label class="m-label" for="alert-pass">current password</label>
            <PasswordInput
              v-model="currentPassword"
              for="alert-pass"
              autocomplete="current-password"
            />
          </div>
          <div class="flex gap-2 justify-end">
            <button
              v-if="isVerifying || watcherStore.pendingAlertEmail"
              type="button"
              class="m-btn"
              @click="cancelVerification"
            >
              cancel
            </button>
            <button
              v-if="watcherStore.alertEmail && !isVerifying"
              type="button"
              class="m-btn"
              @click="beginChangeEmail"
            >
              change email
            </button>
            <button
              type="button"
              class="m-btn m-btn--primary"
              :disabled="savingEmail"
              @click="isVerifying ? confirmVerification() : startVerification()"
            >
              {{ isVerifying ? 'confirm code' : 'verify email' }}
            </button>
          </div>
        </div>
      </q-card-section>
    </q-card>

    <!-- Max Local Entries (Level 2 only) -->
    <q-card
      v-if="watcherStore.watcherLevel === 2"
      flat
      bordered
      dark
      class="dash-card mb-5"
      data-field="watcher-max-entries"
    >
      <q-card-section>
        <div class="dash-section-title">events kept on this device</div>
        <q-input
          v-model.number="watcherStore.maxLocalEntries"
          dense
          outlined
          dark
          type="number"
          style="max-width: 160px"
          :rules="[(v: number) => (v >= 10 && v <= 10000) || 'between 10 and 10,000']"
          class="dashboard-no-label-field"
        />
      </q-card-section>
    </q-card>

    <!-- Actions (Level 2 desktop) -->
    <div v-if="watcherStore.watcherLevel === 2 && isTauri" class="flex gap-2 mb-5">
      <button type="button" class="m-btn m-btn--sm" :disabled="claiming" @click="claimNow">
        sync now
      </button>
      <button type="button" class="m-btn m-btn--sm m-btn--danger" @click="confirmClearLogs">
        clear log
      </button>
    </div>

    <!-- Log Viewer -->
    <WatcherLog />
  </div>
</template>

<script setup lang="ts">
import PasswordInput from 'src/components/PasswordInput.vue';
import { ref, onMounted, onUnmounted, watch } from 'vue';
import { useQuasar } from 'quasar';
import { useWatcherStore } from 'src/stores/watcher';
import { useNativeShell } from 'src/composables/useNativeShell';
import WatcherLog from './WatcherLog.vue';
import type { WatcherLevel } from 'src/stores/watcher';

const $q = useQuasar();
const watcherStore = useWatcherStore();
const { isTauri } = useNativeShell();

const alertEmailInput = ref('');
const verificationCode = ref('');
const currentPassword = ref('');
const isVerifying = ref(false);
const savingEmail = ref(false);
const claiming = ref(false);
let disposed = false;

onMounted(async () => {
  await watcherStore.fetchSettings();
  if (disposed) return;
  alertEmailInput.value =
    watcherStore.pendingAlertEmail || watcherStore.alertEmail || watcherStore.accountEmail || '';
  isVerifying.value = Boolean(watcherStore.pendingAlertEmail);
  // Auto-start sync worker for Level 2 in desktop
  if (watcherStore.watcherLevel === 2 && isTauri.value) {
    watcherStore.startSyncInterval();
  }
});

onUnmounted(() => {
  disposed = true;
  watcherStore.stopSyncInterval();
});

// Start/stop sync when level changes
watch(
  () => watcherStore.watcherLevel,
  (level) => {
    watcherStore.stopSyncInterval();
    if (level === 2 && isTauri.value) {
      watcherStore.startSyncInterval();
    }
  },
);

function setLevel(level: WatcherLevel) {
  if (level === watcherStore.watcherLevel) return;
  $q.dialog({
    title: 'change log storage',
    message: 'current password',
    prompt: {
      model: '',
      type: 'password',
      isValid: (value: string) => value.length > 0,
    },
    cancel: true,
    persistent: true,
  }).onOk(async (password: string) => {
    try {
      const ok = await watcherStore.updateSettings({
        watcherLevel: level,
        currentPassword: password,
      });
      if (ok) {
        $q.notify({
          type: 'positive',
          message: `watcher set to ${watcherStore.levelLabel}`,
        });
        await watcherStore.loadLogs();
      }
    } catch {
      $q.notify({
        type: 'negative',
        message: 'failed to update watcher level',
      });
    }
  });
}

function beginChangeEmail() {
  isVerifying.value = false;
  verificationCode.value = '';
  alertEmailInput.value =
    watcherStore.pendingAlertEmail || watcherStore.alertEmail || watcherStore.accountEmail || '';
}

async function startVerification() {
  const email = (alertEmailInput.value.trim() || watcherStore.accountEmail || '').trim();

  if (!email || !currentPassword.value) {
    $q.notify({
      type: 'negative',
      message: 'enter an email address and your current password',
    });
    return;
  }

  savingEmail.value = true;
  try {
    const result = await watcherStore.requestAlertEmailVerification(email, currentPassword.value);
    if (result?.success) {
      isVerifying.value = true;
      verificationCode.value = '';
      currentPassword.value = '';
      alertEmailInput.value = email;
      $q.notify({
        type: 'positive',
        message: `verification code sent to ${result.data?.pendingAlertEmail || email}`,
      });
    } else {
      throw new Error(result?.error || 'failed to start verification');
    }
  } catch {
    $q.notify({ type: 'negative', message: 'failed to save email' });
  } finally {
    savingEmail.value = false;
  }
}

async function confirmVerification() {
  if (verificationCode.value.trim().length !== 6) {
    $q.notify({ type: 'negative', message: 'enter the 6-digit code' });
    return;
  }

  savingEmail.value = true;
  try {
    const result = await watcherStore.confirmAlertEmailVerification(verificationCode.value.trim());
    if (result?.success) {
      isVerifying.value = false;
      verificationCode.value = '';
      alertEmailInput.value = watcherStore.alertEmail || watcherStore.accountEmail || '';
      $q.notify({
        type: 'positive',
        message: 'alert email verified and saved',
      });
    } else {
      throw new Error(result?.error || 'verification failed');
    }
  } catch {
    $q.notify({ type: 'negative', message: 'failed to verify code' });
  } finally {
    savingEmail.value = false;
  }
}

async function cancelVerification() {
  savingEmail.value = true;
  try {
    await watcherStore.cancelPendingAlertEmail();
    isVerifying.value = false;
    verificationCode.value = '';
    alertEmailInput.value = watcherStore.alertEmail || watcherStore.accountEmail || '';
    $q.notify({
      type: 'positive',
      message: 'email verification cancelled',
    });
  } catch {
    $q.notify({
      type: 'negative',
      message: 'failed to cancel verification',
    });
  } finally {
    savingEmail.value = false;
  }
}

async function claimNow() {
  claiming.value = true;
  try {
    const count = await watcherStore.claimPendingLogs();
    $q.notify({
      type: count > 0 ? 'positive' : 'info',
      message: count > 0 ? `claimed ${count} event${count > 1 ? 's' : ''}` : 'no pending events',
    });
  } catch {
    $q.notify({ type: 'negative', message: 'claim failed' });
  } finally {
    claiming.value = false;
  }
}

function confirmClearLogs() {
  $q.dialog({
    title: 'clear local logs',
    message: 'permanently deletes every event on this device.',
    ok: { label: 'clear', flat: true, color: 'negative' },
    cancel: { label: 'cancel', flat: true, color: 'grey' },
  }).onOk(async () => {
    const ok = await watcherStore.clearLocalLogs();
    if (ok === false) {
      // Either not running in Tauri, or the DB still has rows (e.g. an
      // in-flight claim re-added them). Tell the user so "clear did nothing"
      // never looks silent/broken.
      if (watcherStore.logs.length > 0) {
        $q.notify({
          type: 'warning',
          message: 'logs were re-synced after clearing, claim now and try again',
        });
      } else {
        $q.notify({
          type: 'negative',
          message: 'clearing failed (desktop only)',
        });
      }
      return;
    }
    $q.notify({ type: 'positive', message: 'local logs cleared' });
  });
}
</script>

<style scoped>
.watcher-level {
  cursor: pointer;
}
.watcher-level:hover .m-row__title {
  color: var(--primary);
}
.watcher-radio {
  flex: none;
  width: 14px;
  height: 14px;
  border: 1px solid var(--dash-muted);
}
.watcher-level[aria-checked='true'] .watcher-radio {
  border-color: var(--primary);
  background: var(--primary);
  box-shadow: inset 0 0 0 3px var(--dash-panel);
}
</style>
