<template>
  <q-page class="arc-page">
    <!-- Reading progress bar -->
    <div class="arc-progress" :style="{ width: `${scrollProgress}%` }" />

    <div class="m-page m-page--narrow">
      <PageHeader :title="pageTitle" back="/archives" back-label="back to archives" />

      <p v-if="archivesStore.archiveLoading" class="m-empty" role="status">decrypting…</p>
      <p v-else-if="forbidden" class="m-empty" role="alert">{{ errorMsg }}</p>
      <p v-else-if="notFound" class="m-empty">this record does not exist, or has been erased</p>

      <article v-else-if="archivesStore.currentArchive" ref="articleRef">
        <header class="arc-meta">
          <time :datetime="archivesStore.currentArchive.createdAt">
            {{ formatDate(archivesStore.currentArchive.createdAt) }}
          </time>
          <p v-if="archivesStore.currentArchive.description">
            {{ archivesStore.currentArchive.description }}
          </p>
        </header>

        <div class="archive-content" v-html="renderedContent" />

        <footer class="arc-footer">
          <span>updated {{ formatDate(archivesStore.currentArchive.updatedAt) }}</span>
          <template v-if="offlineSurfaceVisible">
            <span v-if="archivesStore.currentFromOffline">offline copy</span>
            <button
              v-else-if="!isOfflineAvailableNow"
              type="button"
              class="m-btn"
              :disabled="archivesStore.saving"
              @click="saveOffline"
            >
              <q-icon name="mdi-download" size="16px" />
              {{ archivesStore.saving ? 'encrypting…' : 'save offline' }}
            </button>
            <button v-else type="button" class="m-btn" @click="discardOffline">
              remove offline copy
            </button>
          </template>
        </footer>
      </article>
    </div>
  </q-page>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useQuasar } from 'quasar';
import PageHeader from 'src/components/PageHeader.vue';
import { useArchivesStore } from 'src/stores/archives';
import { isOfflineVaultEnabled } from 'src/crypto/offlineVault';
import { renderArchiveMarkdown } from 'src/utils/archiveMarkdown';
import { resolveOfflineAuthorizedSafely } from 'src/utils/offlineAuthorization';

const route = useRoute();
const $q = useQuasar();
const archivesStore = useArchivesStore();
const scrollProgress = ref(0);
const forbidden = ref(false);
const notFound = ref(false);
const errorMsg = ref('');
const isOfflineAvailableNow = ref(false);

/** Offline vault is only offered on the desktop (Tauri) runtime — zero web surface. */
const isDesktopVault = computed(() => isOfflineVaultEnabled());

/**
 * Authorized offline mode (krul 2026-08): desktop + authenticated on this
 * device + "stay logged in". Without it the save/remove-offline controls and
 * the offline badge disappear (the app just shows offline + retry).
 */
const offlineAuthorized = ref(false);
function resolveOfflineAuthorized() {
  // L18: keychain/probe failures are a denial, never an unhandled rejection.
  return resolveOfflineAuthorizedSafely(
    async () => {
      const m = await import('src/crypto/offlineVault');
      return m.isOfflineModeAuthorized();
    },
    (authorized) => {
      offlineAuthorized.value = authorized;
    },
  );
}
/** All offline archive controls gate here. */
const pageTitle = computed(() => {
  if (forbidden.value) return 'access denied';
  if (notFound.value) return 'not found';
  return archivesStore.currentArchive?.title || 'archive';
});
const offlineSurfaceVisible = computed(() => isDesktopVault.value && offlineAuthorized.value);

/**
 * Archive bodies are editorial markdown rendered with v-html. All parsing,
 * link-scheme filtering and sanitising lives in src/utils/archiveMarkdown.ts
 * (tested in tests/archiveMarkdown.test.ts); never assemble HTML here.
 */
const renderedContent = computed(() => {
  if (!archivesStore.currentArchive?.content) return '';
  return renderArchiveMarkdown(archivesStore.currentArchive.content);
});

function formatDate(dateStr: string): string {
  const d = new Date(dateStr);
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

function handleScroll() {
  const el = document.documentElement;
  const scrollTop = el.scrollTop || document.body.scrollTop;
  const scrollHeight = el.scrollHeight - el.clientHeight;
  scrollProgress.value = scrollHeight > 0 ? (scrollTop / scrollHeight) * 100 : 0;
}

async function loadArchive() {
  const slug = route.params.slug as string;
  if (!slug) return;

  forbidden.value = false;
  notFound.value = false;
  errorMsg.value = '';

  // Mark whether a cached offline copy exists, so the footer can offer
  // "remove offline copy" instead of "save for offline".
  isOfflineAvailableNow.value =
    isOfflineVaultEnabled() && (await archivesStore.isOfflineAvailable(slug));

  const result = await archivesStore.fetchArchive(slug);
  if (!result.success) {
    if ((result as { forbidden?: boolean }).forbidden) {
      forbidden.value = true;
      errorMsg.value = result.error || 'Unauthorized: Your presence is not recorded here.';
    } else {
      notFound.value = true;
    }
  }
}

async function saveOffline() {
  const slug = route.params.slug as string;
  if (!slug) return;
  const result = await archivesStore.saveArchiveOffline(slug);
  if (result.success) {
    isOfflineAvailableNow.value = true;
    $q.notify({
      type: 'positive',
      message: 'saved. readable offline via the encrypted vault.',
      timeout: 2500,
    });
  } else if (!(result as { disabled?: boolean }).disabled) {
    $q.notify({
      type: 'negative',
      message: result.error || 'failed to save offline copy',
      timeout: 4000,
    });
  }
}

async function discardOffline() {
  const slug = route.params.slug as string;
  if (!slug) return;
  const result = await archivesStore.discardArchiveOffline(slug);
  if (result.success) {
    isOfflineAvailableNow.value = false;
    $q.notify({
      type: 'info',
      message: 'offline copy erased from this device',
      timeout: 2500,
    });
  } else if (!(result as { disabled?: boolean }).disabled) {
    $q.notify({
      type: 'negative',
      message: result.error || 'failed to remove offline copy',
      timeout: 4000,
    });
  }
}

onMounted(() => {
  void loadArchive();
  void resolveOfflineAuthorized();
  window.addEventListener('scroll', handleScroll, { passive: true });
});

onUnmounted(() => {
  window.removeEventListener('scroll', handleScroll);
  archivesStore.currentArchive = null;
});

watch(
  () => route.params.slug,
  () => {
    void loadArchive();
  },
);
</script>

<style>
.arc-progress {
  position: fixed;
  top: 0;
  left: 0;
  z-index: 100;
  height: 1px;
  background: rgb(var(--m-accent-rgb));
}

.arc-meta {
  margin-bottom: var(--sp-6);
  color: rgb(var(--m-textMuted-rgb));
  font-size: var(--fs-md);
}

.arc-meta p {
  margin: var(--sp-2) 0 0;
}

.arc-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  min-height: var(--ctl-h);
  margin-top: var(--sp-7);
  padding-top: var(--sp-4);
  border-top: 1px solid var(--dash-border);
  color: rgb(var(--m-textMuted-rgb));
  font-size: var(--fs-sm);
}

/* Archive markdown content — monospace-first, terminal aesthetic */
.archive-content {
  font-family: var(--font-mono);
  font-size: var(--fs-lg);
  line-height: 1.8;
  color: rgb(var(--m-text-rgb) / 0.86);
}

.archive-content .archive-h {
  font-family: var(--font-mono);
  color: rgb(var(--m-arcText-rgb));
  letter-spacing: 0;
  font-weight: 600;
  margin: 1.8em 0 0.5em;
}

.archive-content > :first-child {
  margin-top: 0;
}

.archive-content h1.archive-h {
  font-size: 1.3em;
}
.archive-content h2.archive-h {
  font-size: 1.15em;
}
.archive-content h3.archive-h {
  font-size: 1em;
}
.archive-content h4.archive-h,
.archive-content h5.archive-h,
.archive-content h6.archive-h {
  font-size: 0.9em;
  color: rgb(var(--m-textMuted-rgb));
}

.archive-content .archive-p {
  margin: 0.9em 0;
}

.archive-content .archive-blockquote {
  border-left: 1px solid rgba(255, 255, 255, 0.1);
  margin: 1.5em 0;
  padding: 0.2em 1.2em;
  background: transparent;
  color: rgb(var(--m-arcMuted-rgb));
  font-style: italic;
  font-size: var(--fs-md);
  letter-spacing: var(--ls-tight);
  line-height: 1.7;
}

.archive-content .archive-codeblock {
  background: rgb(var(--m-elevated-rgb));
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: var(--m-radius-panel);
  padding: 1.25em 1.5em;
  margin: 2em 0;
  overflow-x: auto;
  font-size: var(--fs-sm);
  line-height: 1.6;
  color: #00ff41;
  font-family: var(--font-mono);
  position: relative;
}

.archive-content .archive-codeblock::before {
  content: '>';
  position: absolute;
  top: 8px;
  right: 12px;
  font-size: var(--fs-xs);
  color: rgb(var(--m-success-rgb) / 0.7);
}

.archive-content .archive-inline-code {
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: var(--m-radius-sm);
  padding: 0.1em 0.4em;
  font-size: 0.9em;
  color: #bbb;
}

.archive-content .archive-hr {
  border: none;
  height: 1px;
  background: rgba(255, 255, 255, 0.08);
  margin: 3em 0;
}

.archive-content .archive-link {
  color: rgb(var(--m-textMuted-rgb));
  text-decoration: none;
  border-bottom: 1px solid rgba(255, 255, 255, 0.15);
  transition:
    color 0.2s ease,
    border-color 0.2s ease;
}

.archive-content .archive-link:hover {
  color: rgb(var(--m-accent-rgb));
  border-color: rgb(var(--m-accent-rgb));
}

.archive-content .archive-img {
  max-width: 100%;
  height: auto;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: var(--m-radius-panel);
  margin: 2em 0;
  display: block;
}

.archive-content ol.archive-ol {
  list-style: decimal;
  padding-left: 1.75em;
  margin: 1.5em 0;
}

.archive-content ol.archive-ol .archive-li {
  padding-left: 0;
}

.archive-content ol.archive-ol .archive-li::before {
  content: none;
}

.archive-content .archive-ul {
  list-style: none;
  padding-left: 0;
  margin: 1.5em 0;
}

.archive-content .archive-li {
  position: relative;
  padding-left: 1.5em;
  margin: 0.5em 0;
}

.archive-content .archive-li::before {
  content: '—';
  position: absolute;
  left: 0;
  color: rgb(var(--m-textFaint-rgb));
}
</style>
