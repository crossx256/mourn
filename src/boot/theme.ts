import { defineBoot } from '#q-app';
import { watch } from 'vue';
import { useAuthStore } from 'src/stores/auth';
import { useDevicePreferencesStore } from 'src/stores/devicePreferences';
import { THEME_ENABLED, useThemeStore } from 'src/stores/theme';
import { APPEARANCE_STORAGE_KEY } from 'src/theme/preferences';
export default defineBoot(({ router }) => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem('mourn_theme_enabled', String(THEME_ENABLED));
  } catch {
    /* optional cache */
  }
  const theme = useThemeStore();
  theme.hydrateAppearance();
  if (!THEME_ENABLED) return;
  const auth = useAuthStore(),
    device = useDevicePreferencesStore();
  device.hydrate();
  window.addEventListener('storage', (event) => {
    if (event.key === null || event.key === APPEARANCE_STORAGE_KEY) theme.reloadAppearance();
  });
  watch(
    () =>
      [router.currentRoute.value, device.performanceMode, theme.prefs.extras.reduceMotion] as const,
    ([route]) => {
      theme.suspended =
        route.name === 'profile' ||
        /^\/(login|forgot-password|reset-password|verify-email|register)(\/|$)/.test(route.path);
      theme.render();
    },
    { immediate: true },
  );
  watch(
    () => auth.user?.id,
    (id) => {
      void theme.setAccount(id == null ? '' : String(id));
    },
    { immediate: true },
  );
  window.addEventListener('online', () => {
    if (theme.pending) void theme.sync();
  });
});
