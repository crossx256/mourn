<template>
  <div>
    <q-card flat bordered dark class="dash-card mb-5" data-field="discord-rpc">
      <q-card-section>
        <div class="dash-section-title">discord</div>
        <div class="m-setting">
          <div class="m-setting__text">
            show mourn in your discord status
            <small>needs activity privacy on and a visible status in discord</small>
          </div>
          <q-toggle
            dense
            aria-label="discord rich presence"
            :model-value="appSettingsStore.discordRpcEnabled"
            :disable="applyingDiscordRpc || !isTauri"
            @update:model-value="handleDiscordRpcToggle"
          />
        </div>
        <div class="app-rpc-status" :class="rpcStatusClass">
          <span class="app-rpc-status-dot" :class="rpcDotClass"></span>
          <span>{{ rpcStatusLabel }}</span>
          <button
            v-if="appSettingsStore.discordRpcStatus === 'failed'"
            type="button"
            class="m-btn m-btn--sm"
            :disabled="reconnectingDiscordRpc"
            @click="handleReconnectDiscordRpc"
          >
            reconnect
          </button>
        </div>
        <!-- Without the reason, a broken RPC link looks the same as a missing one. -->
        <p
          v-if="
            appSettingsStore.discordRpcStatus === 'failed' && appSettingsStore.discordRpcMessage
          "
          class="m-error"
        >
          {{ appSettingsStore.discordRpcMessage }}
        </p>
      </q-card-section>
    </q-card>
    <q-card flat bordered dark class="dash-card mb-5" data-field="hardware-acceleration">
      <q-card-section>
        <div class="dash-section-title">graphics</div>
        <div class="m-setting">
          <div class="m-setting__text">
            hardware acceleration
            <small>{{
              graphicsToggleSupported
                ? 'restarts mourn. turn off only if the display glitches'
                : 'not available on macos'
            }}</small>
          </div>
          <q-toggle
            dense
            aria-label="hardware acceleration"
            :model-value="hardwareAccelerationEnabled"
            :disable="!isTauri || !graphicsToggleSupported || applyingGraphicsPreference"
            @update:model-value="handleHardwareAccelerationToggle"
          />
        </div>
      </q-card-section>
    </q-card>
    <q-card flat bordered dark class="dash-card mb-5" data-field="in-app-message-banner">
      <q-card-section>
        <div class="dash-section-title">notifications</div>
        <div class="m-setting">
          <div class="m-setting__text">message banners while the app is open</div>
          <q-toggle
            dense
            aria-label="message banners"
            :model-value="appSettingsStore.inAppMessageBanner"
            @update:model-value="handleInAppMessageBannerToggle"
          />
        </div>
      </q-card-section>
    </q-card>
    <q-card flat bordered dark class="dash-card mb-5" data-field="random-system-messages">
      <q-card-section>
        <div class="dash-section-title">home</div>
        <div class="m-setting">
          <div class="m-setting__text">random system messages</div>
          <q-toggle
            dense
            aria-label="random system messages"
            :model-value="appSettingsStore.randomSystemMessagesEnabled"
            @update:model-value="handleRandomSystemMessagesToggle"
          />
        </div>
      </q-card-section>
    </q-card>
    <q-card flat bordered dark class="dash-card mb-5" data-field="stay-minimized">
      <q-card-section>
        <div class="dash-section-title">window</div>
        <div class="m-setting">
          <div class="m-setting__text">
            close to tray
            <small>{{
              stayMinimizedSupported
                ? 'keeps running so you still get messages'
                : 'not available on linux'
            }}</small>
          </div>
          <q-toggle
            dense
            aria-label="close to tray"
            :model-value="appSettingsStore.stayMinimized"
            :disable="!isTauri || !stayMinimizedSupported"
            @update:model-value="handleStayMinimizedToggle"
          />
        </div>
      </q-card-section>
    </q-card>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useQuasar } from 'quasar';
import { useAppSettingsStore } from 'src/stores/appSettings';
import { useDiscordRpc } from 'src/composables/useDiscordRpc';
import { useNativeShell } from 'src/composables/useNativeShell';
import { isStayMinimizedSupported } from 'src/utils/desktopPlatform';
import { showArrivalBanner } from 'src/composables/useArrivalBanner';
// import { unlockAudio, playNotificationSound } from 'src/utils/notificationSound';

const $q = useQuasar();
const appSettingsStore = useAppSettingsStore();
const { syncDiscordRpc, reconnectDiscordRpc } = useDiscordRpc();
const { isTauri } = useNativeShell();

// "Stay minimized" is Windows-only (see src/utils/desktopPlatform.ts).
const stayMinimizedSupported = computed(() => isStayMinimizedSupported());

// Raw Tauri 2 IPC bridge for the app-lifecycle commands. Only present in the
// desktop build; guarded by `isTauri` in the toggles that call it.
function tauriInvoke<T = unknown>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const internals = (window as any).__TAURI_INTERNALS__;
  if (!internals) return Promise.reject('not in tauri');
  return internals.invoke(cmd, args) as Promise<T>;
}

const applyingDiscordRpc = ref(false);
const reconnectingDiscordRpc = ref(false);
const applyingGraphicsPreference = ref(false);
const hardwareAccelerationEnabled = ref(true);
const graphicsToggleSupported = ref(false);
// const testingSound = ref(false);

const rpcStatusLabel = computed(() => {
  if (appSettingsStore.discordRpcStatus === 'connected') return 'rpc connected';
  if (appSettingsStore.discordRpcStatus === 'failed') return 'failed to connect';
  return 'rpc disabled';
});

const rpcStatusClass = computed(() => {
  if (appSettingsStore.discordRpcStatus === 'connected') return 'app-rpc-status--connected';
  if (appSettingsStore.discordRpcStatus === 'failed') return 'app-rpc-status--failed';
  return 'app-rpc-status--disabled';
});

const rpcDotClass = computed(() => {
  if (appSettingsStore.discordRpcStatus === 'connected') return 'app-rpc-status-dot--connected';
  if (appSettingsStore.discordRpcStatus === 'failed') return 'app-rpc-status-dot--failed';
  return 'app-rpc-status-dot--disabled';
});

onMounted(async () => {
  if (!isTauri.value) return;
  try {
    const status = await tauriInvoke<{
      hardwareAccelerationPreference?: boolean;
      graphicsToggleSupported?: boolean;
    }>('get_system_status');
    // A status-read failure (or a command payload that drifts from the
    // renderer's shape) must never leave this toggle permanently disabled — it
    // is the only way a user can opt out of a broken GPU driver. Fall back to
    // "supported / hardware preferred" and let the toggle be used.
    hardwareAccelerationEnabled.value =
      typeof status.hardwareAccelerationPreference === 'boolean'
        ? status.hardwareAccelerationPreference
        : true;
    graphicsToggleSupported.value =
      typeof status.graphicsToggleSupported === 'boolean' ? status.graphicsToggleSupported : true;
  } catch (error) {
    console.warn('[AppTab] Failed to read graphics preference:', error);
    graphicsToggleSupported.value = true;
  }
});

async function handleHardwareAccelerationToggle(enabled: boolean) {
  if (applyingGraphicsPreference.value) return;
  applyingGraphicsPreference.value = true;
  try {
    await tauriInvoke('set_hardware_acceleration_preference', { enabled });
    hardwareAccelerationEnabled.value = enabled;
    $q.notify({
      type: 'info',
      message: enabled
        ? 'restarting with hardware acceleration preferred'
        : 'restarting with software rendering',
      timeout: 1800,
    });
    window.setTimeout(async () => {
      try {
        const { relaunch } = await import('@tauri-apps/plugin-process');
        await relaunch();
      } catch (error) {
        applyingGraphicsPreference.value = false;
        console.warn('[AppTab] Failed to restart after graphics change:', error);
        // The preference is written but the restart did not happen, so the
        // change is not live yet. Say so instead of failing silently.
        $q.notify({
          type: 'warning',
          message: 'graphics preference saved, close and reopen mourn to apply it',
          timeout: 4000,
        });
      }
    }, 500);
  } catch (error) {
    applyingGraphicsPreference.value = false;
    $q.notify({ type: 'negative', message: String(error) });
  }
}

async function handleDiscordRpcToggle(enabled: boolean) {
  if (applyingDiscordRpc.value) {
    return;
  }

  appSettingsStore.setDiscordRpcEnabled(enabled);
  applyingDiscordRpc.value = true;

  try {
    const result = await syncDiscordRpc(enabled);

    if (result.ok) {
      appSettingsStore.setDiscordRpcStatus(enabled ? 'connected' : 'idle', result.message);
      $q.notify({
        type: 'positive',
        message: enabled ? 'rpc connected' : 'rpc disabled',
      });
      return;
    }

    appSettingsStore.setDiscordRpcStatus('failed', result.message);
    $q.notify({
      type: 'negative',
      message: result.message || 'failed to connect',
    });
  } finally {
    applyingDiscordRpc.value = false;
  }
}

function handleInAppMessageBannerToggle(enabled: boolean) {
  appSettingsStore.setInAppMessageBanner(enabled);
  $q.notify({
    type: enabled ? 'positive' : 'info',
    message: enabled ? 'in-app banners enabled' : 'in-app banners disabled',
  });

  // Preview the real thing when turning it on, so the setting is not a guess.
  // STATIC import (see the note in the store): a dynamic import here can create a
  // second instance of the banner module and the banner never shows.
  if (enabled) {
    showArrivalBanner({
      id: `preview-${Date.now()}`,
      title: 'Mourn',
      body: 'This is how a new message will look inside the app.',
      durationMs: 4000,
    });
  }
}

function handleRandomSystemMessagesToggle(enabled: boolean) {
  appSettingsStore.setRandomSystemMessagesEnabled(enabled);
  $q.notify({
    type: enabled ? 'positive' : 'info',
    message: enabled ? 'system messages enabled' : 'system messages disabled',
  });
}

// async function testSound() {
//   if (testingSound.value) return;
//   testingSound.value = true;
//   try {
//     // The click is a user gesture — unlock autoplay synchronously, then play.
//     unlockAudio();
//     await new Promise((resolve) => setTimeout(resolve, 60));
//     await playNotificationSound();
//     $q.notify({
//       type: 'info',
//       message: 'notification sound played, can you hear it?',
//,
//     });
//   } finally {
//     testingSound.value = false;
//   }
// }

async function handleStayMinimizedToggle(enabled: boolean) {
  // Persist the local preference immediately, then mirror it into Rust so the
  // native close handler knows whether to hide the window to the tray.
  appSettingsStore.setStayMinimized(enabled);

  try {
    await tauriInvoke('set_stay_minimized', { enabled });
  } catch (err) {
    console.warn('[AppTab] Failed to sync stay-minimized to native:', err);
  }

  $q.notify({
    type: enabled ? 'positive' : 'info',
    message: enabled
      ? 'closing the window will keep mourn in the tray'
      : 'mourn will close when the window is closed',
  });
}

async function handleReconnectDiscordRpc() {
  if (reconnectingDiscordRpc.value) {
    return;
  }

  reconnectingDiscordRpc.value = true;
  appSettingsStore.setDiscordRpcStatus('connecting', 'reconnecting to discord...');

  try {
    const result = await reconnectDiscordRpc();

    if (result.ok) {
      appSettingsStore.setDiscordRpcEnabled(true);
      appSettingsStore.setDiscordRpcStatus('connected', result.message);
      $q.notify({
        type: 'positive',
        message: 'rpc connected',
      });
      return;
    }

    appSettingsStore.setDiscordRpcStatus('failed', result.message);
    $q.notify({
      type: 'negative',
      message: result.message || 'failed to connect',
    });
  } finally {
    reconnectingDiscordRpc.value = false;
  }
}
</script>

<style scoped>
.app-rpc-status {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  color: var(--dash-muted);
  font-size: var(--fs-sm);
}
.app-rpc-status-dot {
  width: 8px;
  height: 8px;
  background: var(--dash-muted);
}
.app-rpc-status-dot--connected {
  background: var(--dash-success);
}
.app-rpc-status-dot--failed {
  background: var(--dash-warning);
}
</style>
