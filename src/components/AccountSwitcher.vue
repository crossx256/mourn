<template>
  <div class="acct-switcher">
    <div v-if="activeAccount" class="m-row">
      <q-avatar size="36px" class="acct-avatar">
        <img v-if="activeAccount.profilePicture" :src="activeAccount.profilePicture" alt="" />
        <q-icon v-else name="sym_o_person" size="18px" />
      </q-avatar>
      <div class="m-row__main">
        <span class="m-row__title">{{ activeAccount.displayName || activeAccount.username }}</span>
        <span class="m-row__sub">@{{ activeAccount.username }}</span>
      </div>
      <span class="acct-active">active</span>
    </div>

    <div v-for="acc in otherAccounts" :key="acc.id" class="m-row acct-row">
      <button
        type="button"
        class="acct-switch"
        :disabled="isSwitching"
        :aria-label="`Switch to @${acc.username}`"
        @click="switchToAccount(acc)"
      >
        <q-avatar size="36px" class="acct-avatar">
          <img v-if="acc.profilePicture" :src="acc.profilePicture" alt="" />
          <q-icon v-else name="sym_o_person" size="18px" />
        </q-avatar>
        <span class="m-row__main">
          <span class="m-row__title">{{ acc.displayName || acc.username }}</span>
          <span class="m-row__sub">@{{ acc.username }}</span>
        </span>
      </button>
      <button
        type="button"
        class="acct-remove"
        :aria-label="`Remove saved account @${acc.username}`"
        @click.stop="confirmRemove(acc)"
      >
        <q-icon name="mdi-close" size="16px" />
      </button>
    </div>

    <p v-if="otherAccounts.length === 0 && !activeAccount" class="m-empty">no saved accounts</p>

    <div class="acct-actions">
      <button type="button" class="m-btn" @click="addAccount">add account</button>
      <button v-if="activeAccount" type="button" class="m-btn m-btn--danger" @click="logoutCurrent">
        log out
      </button>
    </div>

    <!-- Remove confirmation dialog -->
    <q-dialog v-model="showRemoveDialog">
      <DialogCard title="remove from this device?" @close="showRemoveDialog = false">
        <p>
          <strong>@{{ removingAccount?.username }}</strong> and its chats are removed from this
          device. the account itself is not deleted.
        </p>
        <template #actions>
          <button type="button" class="m-btn" @click="showRemoveDialog = false">cancel</button>
          <button
            type="button"
            class="m-btn m-btn--primary"
            :disabled="isSwitching"
            @click="doRemove"
          >
            remove
          </button>
        </template>
      </DialogCard>
    </q-dialog>
  </div>
</template>

<script setup lang="ts">
import DialogCard from 'src/components/DialogCard.vue';
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { useRouter } from 'vue-router';
import { useAccountsStore, type SavedAccount } from 'src/stores/accounts';
import { useAuthStore } from 'src/stores/auth';
import { Notify } from 'quasar';
import { useFingerprint } from 'src/composables/useFingerprint';
import { useNavigation } from 'src/composables/useNavigation';

const emit = defineEmits<{ close: [] }>();

const accountsStore = useAccountsStore();
const authStore = useAuthStore();
const router = useRouter();
const { getFingerprint } = useFingerprint();
const { closeSearch } = useNavigation();

const showRemoveDialog = ref(false);
const removingAccount = ref<SavedAccount | null>(null);
const isSwitching = ref(false);
let disposeOverlay: (() => void) | undefined;
onBeforeUnmount(() => {
  disposeOverlay?.();
});

/**
 * Creates a fullscreen fade overlay to mask UI flicker during account switch.
 * The overlay fades in, the switch happens behind it, then it fades out.
 */
function createSwitchOverlay(): { fadeIn: () => Promise<void>; fadeOut: () => Promise<void> } {
  disposeOverlay?.();
  const overlay = document.createElement('div');
  overlay.setAttribute('aria-hidden', 'true');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  Object.assign(overlay.style, {
    position: 'fixed',
    inset: '0',
    zIndex: '99999',
    background: '#000',
    opacity: '0',
    transition: reducedMotion ? 'none' : 'opacity 0.25s ease-in-out',
    pointerEvents: 'all',
  });
  document.body.appendChild(overlay);
  let disposed = false;
  let finishTransition: (() => void) | undefined;
  // A hung switch must never leave an opaque, input-blocking screen behind.
  const deadline = setTimeout(() => dispose(), 10_000);
  function dispose() {
    disposed = true;
    clearTimeout(deadline);
    finishTransition?.();
    overlay.remove();
  }
  disposeOverlay = dispose;
  function transition(opacity: string): Promise<void> {
    if (disposed) return Promise.resolve();
    finishTransition?.();
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timeout);
        overlay.removeEventListener('transitionend', finish);
        overlay.removeEventListener('transitioncancel', finish);
        finishTransition = undefined;
        resolve();
      };
      const timeout = setTimeout(finish, reducedMotion ? 0 : 350);
      finishTransition = finish;
      overlay.addEventListener('transitionend', finish);
      overlay.addEventListener('transitioncancel', finish);
      void overlay.offsetWidth;
      overlay.style.opacity = opacity;
    });
  }
  return {
    fadeIn: () => transition('1'),
    fadeOut: async () => {
      await transition('0');
      dispose();
    },
  };
}

const activeAccount = computed(() => accountsStore.activeAccount);
const otherAccounts = computed(() => accountsStore.inactiveAccounts);

onMounted(async () => {
  await accountsStore.load();
});

async function switchToAccount(acc: SavedAccount) {
  if (isSwitching.value) return;
  isSwitching.value = true;
  emit('close');
  closeSearch();

  const overlay = createSwitchOverlay();

  try {
    await overlay.fadeIn();
    const fingerprint = await getFingerprint();
    const result = await authStore.switchAccount(acc.username, fingerprint);

    if (result.success) {
      await router.push('/');
    } else {
      await router.push({ path: '/login', query: { username: acc.username, switch: '1' } });
    }
  } catch {
    await router.push({ path: '/login', query: { username: acc.username, switch: '1' } });
  } finally {
    try {
      await overlay.fadeOut();
    } finally {
      disposeOverlay?.();
      isSwitching.value = false;
    }
  }
}

function addAccount() {
  emit('close');
  closeSearch();
  if (authStore.isLoggedIn) {
    authStore.logout().then(() => {
      router.push({ path: '/login', query: { add: '1' } });
    });
  } else {
    router.push({ path: '/login', query: { add: '1' } });
  }
}

async function logoutCurrent() {
  emit('close');
  closeSearch();
  await authStore.logout();
  await router.push('/login');
}

function confirmRemove(acc: SavedAccount) {
  removingAccount.value = acc;
  showRemoveDialog.value = true;
}

async function doRemove() {
  const account = removingAccount.value ? { ...removingAccount.value } : null;
  if (!account || isSwitching.value) return;
  isSwitching.value = true;
  try {
    if (authStore.user?.id === account.id) await authStore.logout();
    const { useVaultStore } = await import('src/stores/vault');
    await useVaultStore().clearAllVaultDataForUser(account.id);
    const { useSecureStore } = await import('src/composables/useSecureStore');
    await useSecureStore().removeCredentials(account.username);
    await accountsStore.removeAccount(account.id);
    showRemoveDialog.value = false;
    removingAccount.value = null;
  } catch (error) {
    Notify.create({
      type: 'negative',
      message:
        error instanceof Error
          ? error.message
          : 'Local account removal incomplete. Retry before removing the saved account.',
    });
  } finally {
    isSwitching.value = false;
  }
}
</script>

<style scoped>
.acct-avatar {
  flex: none;
  border: 1px solid var(--dash-border-hover);
}
.acct-active {
  color: var(--primary);
  font-size: var(--fs-sm);
}
.acct-switch {
  display: flex;
  flex: 1;
  align-items: center;
  gap: var(--sp-3);
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.acct-switch:hover .m-row__title {
  color: var(--primary);
}
.acct-remove {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--dash-muted);
  cursor: pointer;
}
.acct-remove:hover {
  color: var(--primary);
}
.acct-actions {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: 1fr;
  gap: var(--sp-2);
  margin-top: var(--sp-4);
}
</style>
