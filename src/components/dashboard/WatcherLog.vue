<template>
  <q-card flat bordered dark class="dash-card mb-5" data-field="watcher-logs">
    <q-card-section>
      <div class="dash-section-title dash-section-title--bar">
        <span>security log</span>
        <button
          v-if="watcherStore.watcherLevel >= 2"
          type="button"
          class="m-btn m-btn--sm"
          :disabled="watcherStore.logsLoading"
          @click="refresh"
        >
          refresh
        </button>
      </div>

      <!-- Terminal-style log viewer -->
      <div v-if="watcherStore.watcherLevel >= 2" class="watcher-terminal">
        <!-- Loading -->
        <div
          v-if="watcherStore.logsLoading && watcherStore.logs.length === 0"
          class="p-4 text-muted"
        >
          loading…
        </div>

        <!-- Empty -->
        <div v-else-if="watcherStore.logs.length === 0" class="p-4 text-muted">no events yet</div>

        <!-- Entries -->
        <div v-else class="p-2">
          <div v-for="entry in watcherStore.logs" :key="entry.id" class="watcher-row">
            <!-- Timestamp -->
            <span class="watcher-ts">{{ formatTimestamp(entry.createdAt) }}</span>

            <!-- Status dot -->
            <span class="watcher-dot" :class="entry.success ? 'bg-dash-success' : 'bg-primary'" />

            <!-- Event type -->
            <span class="watcher-event" :class="eventColor(entry.eventType)">
              {{ entry.eventType }}
            </span>

            <!-- IP -->
            <span class="watcher-ip">
              {{ entry.ipAddress || '—' }}
            </span>

            <!-- Metadata snippet -->
            <span class="watcher-meta">
              {{ metaSnippet(entry.metadata) }}
            </span>
          </div>
        </div>
      </div>

      <!-- Level 1 message -->
      <p v-else class="m-empty">the log is off</p>
    </q-card-section>
  </q-card>
</template>

<script setup lang="ts">
import { onMounted } from 'vue';
import { useWatcherStore } from 'src/stores/watcher';

const watcherStore = useWatcherStore();

onMounted(async () => {
  await watcherStore.loadLogs();
});

async function refresh() {
  await watcherStore.loadLogs();
}

function formatTimestamp(value: string) {
  const d = new Date(value);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function eventColor(eventType: string) {
  if (
    eventType.includes('FAILURE') ||
    eventType.includes('BANNED') ||
    eventType.includes('LOCKOUT') ||
    eventType.includes('SUSPICIOUS')
  ) {
    return 'text-primary';
  }
  if (
    eventType.includes('SUCCESS') ||
    eventType.includes('GRANTED') ||
    eventType.includes('CREATED')
  ) {
    return 'text-dash-success';
  }
  if (eventType.includes('CHANGED') || eventType.includes('RESET')) {
    return 'text-dash-warning';
  }
  return 'text-dash-muted';
}

function metaSnippet(metadata?: Record<string, unknown> | null) {
  if (!metadata) return '';
  const details = metadata.details ?? metadata.reason ?? metadata.path ?? '';
  return (typeof details === 'string' ? details : JSON.stringify(details)).slice(0, 80);
}
</script>

<style scoped>
.watcher-terminal {
  background: rgb(var(--m-bg-rgb));
  border: 1px solid var(--dash-border);
  font-family: var(--font-mono);
  font-size: var(--fs-sm);
  overflow-y: auto;
  max-height: 420px;
  scrollbar-width: thin;
  scrollbar-color: var(--dash-border-hover) rgb(var(--m-bg-rgb));
}

.watcher-row {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: var(--sp-2) 0;
  border-bottom: 1px solid var(--dash-border);
  transition: background 0.1s;
}
.watcher-row:hover {
  background: var(--dash-card);
}

.watcher-ts {
  color: var(--dash-muted);
  flex-shrink: 0;
  width: 140px;
}

.watcher-dot {
  flex-shrink: 0;
  width: 8px;
  height: 8px;
  margin-top: 5px;
}

.watcher-event {
  flex-shrink: 0;
  width: 200px;
}

.watcher-ip {
  color: var(--dash-muted);
  flex-shrink: 0;
  width: 120px;
}

.watcher-meta {
  color: var(--dash-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
}
</style>
