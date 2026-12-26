<template>
  <q-dialog v-model="visible">
    <DialogCard title="downloads" size="md" :close-disabled="busy" @close="close">
      <p class="m-hint">saved encrypted on this device, readable only in the app</p>
      <q-input
        v-model="search"
        dense
        outlined
        square
        placeholder="search archives"
        aria-label="search archives"
      >
        <template #prepend><q-icon name="mdi-magnify" size="18px" /></template>
      </q-input>

      <p v-if="busy" class="m-hint" role="status">{{ busyLabel }}</p>
      <p v-else-if="statusMsg" :class="statusIsError ? 'm-note' : 'm-hint'" role="status">
        {{ statusMsg }}
      </p>

      <p v-if="loading" class="m-empty">loading…</p>
      <p v-else-if="filteredArchives.length === 0" class="m-empty">
        {{ search ? 'no matching archives' : 'no archives' }}
      </p>
      <ul v-else class="downloads-list">
        <li v-for="archive in filteredArchives" :key="archive.id">
          <q-checkbox
            dense
            :model-value="selected.has(archive.slug)"
            :disable="busy || savedSet.has(archive.slug) || archive.encrypted || !archive.isPublic"
            :label="archive.encrypted || !archive.isPublic ? 'restricted' : archive.title"
            @update:model-value="toggle(archive.slug)"
          />
          <template v-if="savedSet.has(archive.slug)">
            <span class="m-hint">{{ formatSize(sizes[archive.slug] || 0) }}</span>
            <button
              type="button"
              class="m-btn m-btn--sm"
              :disabled="busy"
              aria-label="delete offline copy"
              @click="deleteOffline(archive.slug)"
            >
              delete
            </button>
          </template>
          <button
            v-else-if="!archive.encrypted && archive.isPublic"
            type="button"
            class="m-btn m-btn--sm"
            :disabled="busy || !online"
            @click="downloadOne(archive.slug)"
          >
            save
          </button>
        </li>
      </ul>

      <template #actions>
        <button type="button" class="m-btn downloads-select" :disabled="busy" @click="toggleAll">
          {{ allSelected ? 'clear all' : 'select all' }}
        </button>
        <button
          type="button"
          class="m-btn"
          :disabled="selected.size === 0 || busy"
          @click="downloadSelected"
        >
          save selected{{ selected.size ? ` (${selected.size})` : '' }}
        </button>
        <button type="button" class="m-btn m-btn--primary" :disabled="busy" @click="syncAll">
          {{ syncing ? 'syncing…' : 'sync all' }}
        </button>
      </template>
    </DialogCard>
  </q-dialog>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import DialogCard from 'src/components/DialogCard.vue';
import { useArchivesStore } from 'src/stores/archives';
import type { ArchiveListItem } from 'src/types/archives';

const props = defineProps<{ modelValue: boolean }>();
const emit = defineEmits<{ (e: 'update:modelValue', v: boolean): void }>();

const archivesStore = useArchivesStore();

const selected = ref<Set<string>>(new Set());
const savedSet = ref<Set<string>>(new Set());
const sizes = ref<Record<string, number>>({});
const busy = ref(false);
const syncing = ref(false);
const busyLabel = ref('');
const statusMsg = ref('');
const statusIsError = ref(false);
const loading = ref(false);
const search = ref('');
const online = ref(typeof navigator !== 'undefined' ? navigator.onLine : true);

const visible = computed({
  get: () => props.modelValue,
  set: (v: boolean) => emit('update:modelValue', v),
});

const allArchives = computed<ArchiveListItem[]>(() => archivesStore.archives);

/** Search filter: title/slug, case-insensitive, applied client-side. */
const filteredArchives = computed<ArchiveListItem[]>(() => {
  const term = search.value.trim().toLowerCase();
  if (!term) return allArchives.value;
  return allArchives.value.filter(
    (a) => a.title.toLowerCase().includes(term) || a.slug.toLowerCase().includes(term),
  );
});

const allSelected = computed(
  () => filteredArchives.value.length > 0 && selected.value.size === filteredArchives.value.length,
);

function formatSize(bytes: number): string {
  if (bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = bytes;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function close() {
  if (busy.value) return;
  emit('update:modelValue', false);
  selected.value = new Set();
  statusMsg.value = '';
  search.value = '';
}

function toggle(slug: string) {
  if (busy.value) return;
  const next = new Set(selected.value);
  if (next.has(slug)) next.delete(slug);
  else next.add(slug);
  selected.value = next;
}

function toggleAll() {
  if (busy.value) return;
  if (allSelected.value) {
    selected.value = new Set();
  } else {
    selected.value = new Set(
      filteredArchives.value.filter((a) => !a.encrypted && a.isPublic).map((a) => a.slug),
    );
  }
}

async function refresh() {
  loading.value = true;
  await archivesStore.fetchArchives(1);
  const saved = await archivesStore.listOfflineArchives();
  savedSet.value = new Set(saved);
  sizes.value = {};
  await Promise.all(
    saved.map(async (slug) => {
      sizes.value[slug] = await archivesStore.getOfflineArchiveSize(slug);
    }),
  );
  loading.value = false;
}

function report(result: { downloaded: string[]; failed: string[]; skipped: string[] }) {
  const parts: string[] = [];
  if (result.downloaded.length) parts.push(`${result.downloaded.length} saved`);
  if (result.skipped.length) parts.push(`${result.skipped.length} already saved`);
  if (result.failed.length) parts.push(`${result.failed.length} failed`);
  statusIsError.value = result.failed.length > 0;
  statusMsg.value =
    `done. ${parts.join(' — ')}.` + (result.failed.length ? ' (check connection or access)' : '');
  const nextSaved = new Set([...savedSet.value, ...result.downloaded, ...result.skipped]);
  savedSet.value = new Set(
    [...nextSaved].filter((s) => allArchives.value.some((a) => a.slug === s)),
  );
  void Promise.all(
    result.downloaded.map(async (slug) => {
      sizes.value[slug] = await archivesStore.getOfflineArchiveSize(slug);
    }),
  );
}

async function downloadSelected() {
  if (selected.value.size === 0 || busy.value) return;
  busy.value = true;
  busyLabel.value = `encrypting ${selected.value.size} selected…`;
  statusMsg.value = '';
  const slugs = [...selected.value];
  const result = await archivesStore.downloadArchivesOffline(slugs);
  report(result);
  selected.value = new Set();
  busy.value = false;
}

async function downloadOne(slug: string) {
  if (busy.value) return;
  busy.value = true;
  busyLabel.value = `downloading ${slug}…`;
  statusMsg.value = '';
  const result = await archivesStore.downloadArchivesOffline([slug]);
  report(result);
  busy.value = false;
}

async function deleteOffline(slug: string) {
  if (busy.value) return;
  busy.value = true;
  busyLabel.value = `removing offline copy…`;
  statusMsg.value = '';
  const res = await archivesStore.discardArchiveOffline(slug);
  if (res.success) {
    const next = new Set(savedSet.value);
    next.delete(slug);
    savedSet.value = next;
    selected.value.delete(slug);
    delete sizes.value[slug];
    statusIsError.value = false;
    statusMsg.value = 'offline copy removed.';
  } else {
    statusIsError.value = true;
    statusMsg.value = res.error || 'failed to remove the offline copy.';
  }
  busy.value = false;
}

async function syncAll() {
  if (busy.value) return;
  busy.value = true;
  syncing.value = true;
  busyLabel.value = 'syncing all archives…';
  statusMsg.value = '';
  const result = await archivesStore.syncAllOffline();
  report(result);
  syncing.value = false;
  busy.value = false;
}

function handleOnline() {
  online.value = true;
}
function handleOffline() {
  online.value = false;
}

onMounted(async () => {
  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);
  await refresh();
});

onUnmounted(() => {
  window.removeEventListener('online', handleOnline);
  window.removeEventListener('offline', handleOffline);
});

watch(
  () => props.modelValue,
  (open) => {
    if (open) void refresh();
  },
);
</script>

<style scoped>
.downloads-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.downloads-list li {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  min-height: 48px;
  border-bottom: 1px solid var(--dash-border);
}

.downloads-list :deep(.q-checkbox) {
  flex: 1 1 auto;
  min-width: 0;
}

.downloads-list :deep(.q-checkbox__label) {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.downloads-select {
  margin-right: auto;
}
</style>
