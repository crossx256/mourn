import { ref } from 'vue';
import type { Router } from 'vue-router';
import { isMobileAuthRuntime } from 'src/services/mobileAuth';

/**
 * Android App Links for registration activation.
 *
 * The backend builds activation links as `https://mourn.live/register?token=...`
 * (see utils/frontendUrl.js). The native activity validates the exact destination
 * before handing only the raw token to JS. The token is held in memory, consumed
 * once, never persisted and never written into the route URL or navigation
 * history.
 */
export const ACTIVATION_HOST = 'mourn.live';
export const ACTIVATION_PATH = '/register';
export const ACTIVATION_TOKEN_PATTERN = /^[a-f0-9]{64}$/i;

export interface ParsedActivationLink {
  token: string | null;
  invalid: boolean;
}

export const pendingActivationLink = ref<ParsedActivationLink | null>(null);

/**
 * Strictly parse an Android App Link for registration activation.
 *
 * Returns null for any URL that is not the exact HTTPS activation host/path.
 * A URL on the right host/path with a missing, repeated, extra or malformed
 * token is returned as `{ token: null, invalid: true }` so the UI can show an
 * invalid-link state instead of silently treating it as an ordinary route.
 */
export function parseActivationLink(rawUrl: string): ParsedActivationLink | null {
  let url: URL;
  try {
    url = new URL(String(rawUrl || ''));
  } catch {
    return null;
  }

  if (url.protocol !== 'https:') return null;
  if (url.hostname.toLowerCase() !== ACTIVATION_HOST) return null;
  if (url.port) return null;
  if (url.username || url.password) return null;
  if (url.pathname !== ACTIVATION_PATH) return null;
  if (url.hash) return null;

  const keys = [...new Set(url.searchParams.keys())];
  const values = url.searchParams.getAll('token');
  if (keys.length !== 1 || keys[0] !== 'token' || values.length !== 1) {
    return { token: null, invalid: true };
  }

  const token = String(values[0] || '').trim().toLowerCase();
  if (!ACTIVATION_TOKEN_PATTERN.test(token)) return { token: null, invalid: true };
  return { token, invalid: false };
}

export function clearPendingActivationLink(): void {
  pendingActivationLink.value = null;
}

interface ActivationLinkPlugin {
  getPendingToken(): Promise<{ token?: string; invalid?: boolean }>;
  addListener(
    eventName: string,
    listener: () => void,
  ): Promise<{ remove: () => Promise<void> | void } | void> | { remove: () => Promise<void> | void } | void;
}

let installed = false;
let pluginRef: ActivationLinkPlugin | null = null;
let listenerHandle: { remove: () => Promise<void> | void } | null = null;

/**
 * Install the native App Link handoff into the SPA.
 *
 * Boot calls this without awaiting router readiness: the app must never hang on
 * deep-link setup. `getPendingToken()` is the only place the native pending
 * token is consumed, making delivery one-time even if both the boot read and a
 * warm-start event fire.
 */
export async function installMobileActivationLinks(router: Router): Promise<void> {
  if (!isMobileAuthRuntime() || installed) return;
  installed = true;

  const { registerPlugin } = await import('@capacitor/core');
  const plugin = registerPlugin<ActivationLinkPlugin>('MournActivationLink');
  pluginRef = plugin;

  const ready = Promise.resolve(typeof router.isReady === 'function' ? router.isReady() : undefined);

  const applyPending = async () => {
    const active = pluginRef;
    if (!active) return;
    let result: { token?: string; invalid?: boolean } | undefined;
    try {
      result = await active.getPendingToken();
    } catch {
      return;
    }
    if (!result) return;

    const token = typeof result.token === 'string' ? result.token.trim().toLowerCase() : '';
    if (token && ACTIVATION_TOKEN_PATTERN.test(token)) {
      pendingActivationLink.value = { token, invalid: false };
    } else if (result.invalid || result.token !== undefined) {
      pendingActivationLink.value = { token: null, invalid: true };
    } else {
      return;
    }

    if (router.currentRoute?.value?.path !== ACTIVATION_PATH) {
      try {
        await router.push({ path: ACTIVATION_PATH });
      } catch {
        // A navigation failure must not leave an unhandled rejection in boot.
      }
    }
  };

  const wake = () => {
    void ready.then(applyPending).catch(() => {});
  };

  try {
    const handle = await plugin.addListener('activationLinkAvailable', wake);
    if (handle) listenerHandle = handle;
  } catch {
    // Cold-start getPendingToken below still works if the listener cannot attach.
  }

  void ready.then(applyPending).catch(() => {});
}

/** Test seam: drop installation state so a case can install a fresh mock plugin. */
export function resetMobileActivationLinksForTests(): void {
  installed = false;
  pluginRef = null;
  pendingActivationLink.value = null;
  if (listenerHandle) {
    try {
      void listenerHandle.remove();
    } catch {
      // ignore cleanup failure in tests
    }
  }
  listenerHandle = null;
}
