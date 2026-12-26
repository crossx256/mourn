<template>
  <div class="calls-panel">
    <div class="calls-panel-head">
      <div class="calls-search">
        <q-icon name="search" size="14px" />
        <input
          v-model.trim="query"
          type="search"
          class="calls-search-input"
          placeholder="search calls"
          aria-label="Search calls"
        />
      </div>
      <div class="calls-filters" role="tablist" aria-label="Call filter">
        <button
          v-for="filter in FILTERS"
          :key="filter.key"
          type="button"
          role="tab"
          :aria-selected="activeFilter === filter.key"
          class="calls-filter"
          :class="{ 'is-active': activeFilter === filter.key }"
          @click="activeFilter = filter.key"
        >
          {{ filter.label }}
        </button>
      </div>
    </div>

    <div v-if="calls.loading && !calls.history.length" class="calls-state">
      <q-spinner size="20px" />
    </div>
    <div v-else-if="!visibleGroups.length" class="calls-state">
      <q-icon name="mdi-phone-outline" size="28px" class="calls-empty-icon" />
      <span class="calls-empty-title">{{
        hasAnyHistory ? 'No matching calls' : 'No calls yet'
      }}</span>
      <span class="calls-empty-sub">start a voice call from any conversation.</span>
    </div>
    <q-scroll-area v-else class="calls-scroll">
      <template v-for="group in visibleGroups" :key="group.key">
        <div class="calls-day-label">{{ group.label }}</div>
        <div
          v-for="call in group.calls"
          :key="call.id"
          class="calls-row"
          :class="{ 'is-missed': isMissed(call) }"
          role="button"
          tabindex="0"
          @click="emit('select', call.linkId)"
          @keydown.enter.prevent="emit('select', call.linkId)"
          @keydown.space.prevent="emit('select', call.linkId)"
        >
          <span class="calls-avatar" aria-hidden="true">
            <img v-if="peerAvatar(call)" :src="peerAvatar(call)" alt="" />
            <span v-else>{{ initials(call) }}</span>
          </span>
          <span class="calls-main">
            <span class="calls-name">{{ peerName(call) }}</span>
            <span class="calls-meta">
              <q-icon :name="directionIcon(call)" size="13px" />
              {{ historyStatus(call, isIncoming(call)) }}
              <template v-if="call.answeredAt && call.endedAt">
                · {{ callDuration(call) }}</template
              >
            </span>
          </span>
          <span class="calls-side">
            <span class="calls-time">{{ shortTime(call) }}</span>
            <button
              type="button"
              class="calls-callback"
              :aria-label="`Call ${peerName(call)}`"
              :disabled="!callable(call.linkId) || !calls.canCall"
              @click.stop="callBack(call)"
            >
              <q-icon name="mdi-phone-outline" size="16px" />
            </button>
          </span>
        </div>
      </template>
      <div v-if="calls.hasMore" class="calls-more">
        <button
          type="button"
          class="calls-more-btn"
          :disabled="calls.loading"
          @click="calls.loadHistory()"
        >
          {{ calls.loading ? 'Loading…' : 'Load older calls' }}
        </button>
      </div>
    </q-scroll-area>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useCallsStore } from 'src/stores/calls';
import { useLinksStore } from 'src/stores/links';
import { useAuthStore } from 'src/stores/auth';
import type { Link } from 'src/types/links';
import type { ServerCall } from 'src/calls/types';
import { callDuration, historyStatus } from 'src/components/calls/presentation';

const emit = defineEmits<{ (event: 'select', linkId: string): void }>();
const calls = useCallsStore();
const linksStore = useLinksStore();
const auth = useAuthStore();
const query = ref('');
const activeFilter = ref<'all' | 'missed'>('all');
const FILTERS = [
  { key: 'all', label: 'ALL' },
  { key: 'missed', label: 'MISSED' },
] as const;

const myId = computed(() => auth.user?.id ?? '');
function linkFor(call: ServerCall): Link | undefined {
  return (linksStore.links as Link[]).find((row) => row.id === call.linkId);
}
function peerFor(call: ServerCall) {
  const link = linkFor(call);
  if (!link) return null;
  return link.senderId === myId.value ? link.receiver : link.sender;
}
function peerName(call: ServerCall): string {
  const peer = peerFor(call);
  return peer?.profile?.displayName || peer?.username || 'Former contact';
}
function peerAvatar(call: ServerCall): string {
  const peer = peerFor(call) as { profile?: { avatarUrl?: string | null } } | null;
  return peer?.profile?.avatarUrl || '';
}
function initials(call: ServerCall): string {
  const name = peerName(call).trim();
  if (!name) return '?';
  const parts = name.split(/\s+/).slice(0, 2);
  return parts.map((part) => part[0]?.toUpperCase() ?? '').join('') || '?';
}
function isIncoming(call: ServerCall): boolean {
  return call.callerId !== myId.value;
}
function isMissed(call: ServerCall): boolean {
  return isIncoming(call) && (call.state === 'MISSED' || call.endReason === 'timeout');
}
function directionIcon(call: ServerCall): string {
  if (isMissed(call)) return 'mdi-phone-missed';
  return isIncoming(call) ? 'mdi-phone-incoming' : 'mdi-phone-outgoing';
}
function shortTime(call: ServerCall): string {
  const date = new Date(call.createdAt);
  if (!Number.isFinite(date.getTime())) return '';
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  return sameDay
    ? date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString(undefined, { day: '2-digit', month: 'short' });
}
function callable(linkId: string): boolean {
  return (linksStore.activeChains as Link[]).some((link) => link.id === linkId);
}
function callBack(call: ServerCall) {
  if (!calls.canCall || !callable(call.linkId)) return;
  void calls.dial(call.linkId);
}

const hasAnyHistory = computed(() => calls.history.length > 0);
const visibleGroups = computed(() => {
  const needle = query.value.toLowerCase();
  const filtered = calls.history.filter((call) => {
    if (activeFilter.value === 'missed' && !isMissed(call)) return false;
    return !needle || peerName(call).toLowerCase().includes(needle);
  });
  const now = new Date();
  const groups: { key: string; label: string; calls: ServerCall[] }[] = [];
  const today: ServerCall[] = [];
  const yesterday: ServerCall[] = [];
  const earlier: ServerCall[] = [];
  const yesterdayDate = new Date(now);
  yesterdayDate.setDate(now.getDate() - 1);
  for (const call of filtered) {
    const date = new Date(call.createdAt);
    const day = Number.isFinite(date.getTime()) ? date.toDateString() : '';
    if (day && day === now.toDateString()) today.push(call);
    else if (day && day === yesterdayDate.toDateString()) yesterday.push(call);
    else earlier.push(call);
  }
  if (today.length) groups.push({ key: 'today', label: 'TODAY', calls: today });
  if (yesterday.length) groups.push({ key: 'yesterday', label: 'YESTERDAY', calls: yesterday });
  if (earlier.length) groups.push({ key: 'earlier', label: 'EARLIER', calls: earlier });
  return groups;
});

onMounted(() => {
  if (calls.ready) void calls.loadHistory(true);
});
watch(
  () => calls.ready,
  (ready) => {
    if (ready) void calls.loadHistory(true);
  },
);
</script>

<style scoped>
.calls-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  font-family: var(--font-mono);
  color: rgb(var(--m-text-rgb));
}
.calls-panel-head {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 10px 8px;
  border-bottom: 1px solid rgb(var(--m-border-rgb));
}
.calls-search {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border: 1px solid rgb(var(--m-border-rgb));
  background: rgb(var(--m-bg-rgb));
  color: rgb(var(--m-textMuted-rgb));
}
.calls-search-input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  color: rgb(var(--m-text-rgb));
  font: inherit;
  font-size: var(--fs-sm);
}
.calls-search-input::placeholder {
  color: rgb(var(--m-textFaint-rgb));
}
.calls-filters {
  display: flex;
  gap: 6px;
}
.calls-filter {
  border: 1px solid rgb(var(--m-border-rgb));
  background: transparent;
  color: rgb(var(--m-textMuted-rgb));
  font: inherit;
  font-size: var(--fs-xs);
  letter-spacing: var(--ls-label);
  padding: 4px 10px;
  cursor: pointer;
}
.calls-filter.is-active {
  border-color: rgb(var(--m-accent-rgb));
  color: rgb(var(--m-text-rgb));
  background: rgb(var(--m-accent-rgb) / 0.12);
}
.calls-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 36px 16px;
  color: rgb(var(--m-textMuted-rgb));
  text-align: center;
}
.calls-empty-icon {
  color: rgb(var(--m-textFaint-rgb));
}
.calls-empty-title {
  font-size: var(--fs-sm);
  color: rgb(var(--m-text-rgb));
}
.calls-empty-sub {
  font-size: var(--fs-xs);
}
.calls-scroll {
  flex: 1;
  min-height: 0;
}
.calls-day-label {
  padding: 10px 12px 4px;
  font-size: var(--fs-xs);
  letter-spacing: var(--ls-wide);
  color: rgb(var(--m-textFaint-rgb));
}
.calls-row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 8px 10px;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.calls-row:hover,
.calls-row:focus-visible {
  background: rgb(var(--m-hover-rgb));
  outline: none;
}
.calls-avatar {
  flex: 0 0 34px;
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  overflow: hidden;
  border: 1px solid rgb(var(--m-borderStrong-rgb));
  background: rgb(var(--m-card-rgb));
  color: rgb(var(--m-text-rgb));
  font-size: var(--fs-xs);
  letter-spacing: var(--ls-tight);
}
.calls-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.calls-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.calls-name {
  font-size: var(--fs-sm);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.calls-row.is-missed .calls-name {
  color: rgb(var(--m-danger-rgb));
}
.calls-meta {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: var(--fs-xs);
  color: rgb(var(--m-textMuted-rgb));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.calls-row.is-missed .calls-meta {
  color: rgb(var(--m-danger-rgb) / 0.85);
}
.calls-side {
  display: flex;
  align-items: center;
  gap: 6px;
}
.calls-time {
  font-size: var(--fs-xs);
  color: rgb(var(--m-textFaint-rgb));
}
.calls-callback {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  color: rgb(var(--m-textMuted-rgb));
  cursor: pointer;
}
.calls-callback:hover,
.calls-callback:focus-visible {
  color: rgb(var(--m-accent-rgb));
  outline: none;
}
.calls-callback[aria-disabled='true'] {
  opacity: 0.35;
  cursor: not-allowed;
}
.calls-more {
  padding: 10px;
  text-align: center;
}
.calls-more-btn {
  border: 1px solid rgb(var(--m-border-rgb));
  background: transparent;
  color: rgb(var(--m-textMuted-rgb));
  font: inherit;
  font-size: var(--fs-xs);
  padding: 6px 12px;
  cursor: pointer;
}
</style>
