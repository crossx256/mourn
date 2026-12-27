import { defineBoot } from '#q-app';
import { watch } from 'vue';
import { refreshMobileSession } from 'boot/axios';
import { refreshMobileSessionIfDue, isMobileAuthRuntime } from 'src/services/mobileAuth';
import {
  initializeMobilePush,
  syncMobilePushRegistration,
  resetMobilePushForAccountChange,
  flushPendingPushTaps,
} from 'src/services/mobilePush';
import { installMobileActivationLinks } from 'src/services/mobileActivationLinks';
import { startAndroidUpdater } from 'src/services/androidUpdater';
import { mobilePlatform } from 'src/utils/platform';
import { useAuthStore } from 'src/stores/auth';
import { useVaultStore } from 'src/stores/vault';
import { useCallsStore } from 'src/stores/calls';
import { useDashboardStore } from 'src/stores/dashboard';

export default defineBoot(async ({ router }) => {
  if (!isMobileAuthRuntime()) return;
  // Push/session provisioning is OPTIONAL work that must never be able to stop
  // the app from mounting. A rejection here propagates out of Quasar's boot
  // chain, which then never reaches mount() and leaves the user staring at a
  // black screen (that is precisely how the thenable-proxy hang in
  // nativeSecureStorage.ts presented on device). Each step is isolated so a
  // failure degrades to "push unavailable", never to "app does not open".
  await initializeMobilePush(router).catch((error) => {
    console.warn('[Mobile] Push initialization failed', error);
  });
  await installMobileActivationLinks(router).catch((error) => {
    console.warn('[Mobile] Registration link initialization failed', error);
  });
  await applyNativeSystemBars().catch((error) => {
    console.warn('[Mobile] System bars styling failed', error);
  });
  await refreshMobileSessionIfDue(refreshMobileSession).catch((error) => {
    console.warn('[Mobile] Session refresh failed', error);
  });

  const authStore = useAuthStore();
  const vaultStore = useVaultStore();
  const callsStore = useCallsStore();
  const dashboardStore = useDashboardStore();
  let stopAndroidUpdater: (() => void) | null = null;
  void startAndroidUpdater({
    getBlockingState: () => {
      const path = router.currentRoute.value.path;
      const onboarding =
        path === '/register' ||
        path.startsWith('/register/') ||
        path === '/verify-email' ||
        path === '/login' ||
        path === '/forgot-password' ||
        path === '/reset-password';
      return {
        inCall: Boolean(callsStore.busy),
        onboarding,
        unsavedEdits: Boolean(dashboardStore.hasUnsavedChanges),
      };
    },
  })
    .then((controller) => {
      if (controller) stopAndroidUpdater = () => controller.stop();
    })
    .catch((error) => {
      console.warn('[Updates] Android updater unavailable', error);
    });

  let previousAccountKey: string | null = null;

  const stopScopeWatcher = watch(
    () => [authStore.isLoggedIn, authStore.user?.id ?? null, vaultStore.deviceId, authStore.authOperationGeneration] as const,
    ([isLoggedIn, userId, deviceId]) => {
      const nextAccountKey = isLoggedIn && userId ? `${userId}` : null;
      const accountBoundary = previousAccountKey !== null && previousAccountKey !== nextAccountKey;
      previousAccountKey = nextAccountKey;
      if (accountBoundary) {
        // Logout / account switch: drop dedupe keys, queued taps, stored token
        // record and delivered notifications so the next account cannot
        // inherit or navigate into the previous one's UI. Device re-enrollment
        // for the same account is handled by the account+device scope keys in
        // mobilePush (old token record is dropped without rotating Firebase's
        // token under the in-flight registration).
        void resetMobilePushForAccountChange().catch((error) => {
          console.warn('[Push] Account-boundary push cleanup failed', error);
        });
      }
      if (isLoggedIn && deviceId) {
        void syncMobilePushRegistration().catch((error) => {
          console.warn('[Push] Registration synchronization failed', error);
        });
        void flushPendingPushTaps().catch(() => {});
      }
    },
    { immediate: true },
  );

  let removeAppListener: (() => Promise<void>) | null = null;
  try {
    const { App } = await import('@capacitor/app');
    const handle = await App.addListener('appStateChange', ({ isActive }) => {
      if (!isActive) return;
      void refreshMobileSessionIfDue(refreshMobileSession).catch(() => {});
      if (!authStore.isLoggedIn) return;
      if (vaultStore.deviceId) {
        void syncMobilePushRegistration().catch(() => {});
        void flushPendingPushTaps().catch(() => {});
      }
      // Reconcile from the server on resume instead of waiting for the next
      // 5-minute notification poll or a push that may have been missed while
      // the process was gone. Push-triggered notification reconciliation is
      // silent so this never adds a second chime on top of the arrival path.
      void (async () => {
        if (!vaultStore.isInitialized) {
          await vaultStore.initialize().catch((error) => {
            console.warn('[Mobile] Background vault warm-up failed', error);
          });
        } else if (typeof vaultStore.fetchPendingMessages === 'function') {
          await vaultStore.fetchPendingMessages({ forceRetry: true }).catch(() => {});
        }
        try {
          const { useNotificationsStore } = await import('src/stores/notifications');
          await useNotificationsStore().fetchNotifications({ silent: true }).catch(() => {});
        } catch {
          /* notifications store unavailable */
        }
      })();
    });
    removeAppListener = () => handle.remove();
  } catch (error) {
    console.warn('[Mobile] App lifecycle listener unavailable', error);
  }

  if (import.meta.hot) {
    import.meta.hot.dispose(() => {
      stopScopeWatcher();
      stopAndroidUpdater?.();
      void removeAppListener?.().catch(() => {});
    });
  }
});

/**
 * Android system bars.
 *
 * targetSdk 36 means Android 15+ forces edge-to-edge: the WebView draws under the
 * status bar, so the bar's "background" IS our own content and the only thing left
 * to control is the ICON style. Without this the bar kept the system default for a
 * light theme, which on a black app showed up as a pale strip with washed-out
 * icons. Style.Dark = light text for dark backgrounds.
 *
 * setBackgroundColor is ignored under enforced edge-to-edge (and warns on some
 * ROMs), so it is best-effort and can never fail the boot.
 */
async function applyNativeSystemBars(): Promise<void> {
  if (mobilePlatform() !== 'android') return;
  const { StatusBar, Style } = await import('@capacitor/status-bar');
  await StatusBar.setStyle({ style: Style.Dark });
  await StatusBar.setBackgroundColor({ color: '#000000' }).catch(() => {});
  await StatusBar.setOverlaysWebView({ overlay: true }).catch(() => {});
}
