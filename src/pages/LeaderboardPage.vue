<template>
  <q-page class="leaderboard-page">
    <main class="m-page">
      <PageHeader title="leaderboard">
        <div class="leaderboard-tabs" role="group" aria-label="sort rankings by">
          <button
            v-for="type in sortOptions"
            :key="type"
            type="button"
            :class="{ 'is-active': currentSort === type }"
            :aria-pressed="currentSort === type"
            @click="changeSort(type)"
          >
            {{ type }}
          </button>
        </div>
      </PageHeader>

      <div class="leaderboard-results" :aria-busy="loading">
        <div v-if="loading" role="status" aria-label="loading rankings">
          <div v-for="n in 8" :key="n" class="leaderboard-row">
            <q-skeleton type="text" width="24px" />
            <div class="leaderboard-user">
              <q-skeleton type="QAvatar" size="36px" />
              <q-skeleton type="text" width="110px" />
            </div>
            <q-skeleton type="text" width="45px" class="leaderboard-value" />
          </div>
        </div>

        <div v-else-if="errorMessage" class="m-empty" role="alert">
          <p>{{ errorMessage }}</p>
          <button type="button" class="m-btn" @click="fetchLeaderboard">retry</button>
        </div>

        <ol
          v-else-if="users.length"
          class="leaderboard-list"
          :aria-label="`${currentSort} rankings`"
        >
          <li v-for="(user, index) in users" :key="user.username" class="leaderboard-row">
            <span class="leaderboard-rank">{{ String(index + 1).padStart(2, '0') }}</span>
            <div class="leaderboard-user">
              <q-avatar size="36px" class="leaderboard-avatar">
                <q-img
                  :src="user.profilePicture || blackPixel"
                  spinner-color="primary"
                  spinner-size="12px"
                  decoding="async"
                  fetchpriority="low"
                />
              </q-avatar>
              <router-link :to="`/${user.username}`" :title="user.username">
                {{ user.username }}
              </router-link>
            </div>
            <span class="leaderboard-value">{{ formatValue(user[currentSort]) }}</span>
          </li>
        </ol>

        <div v-else class="m-empty" role="status">no one ranked by {{ currentSort }} yet</div>
      </div>
    </main>
  </q-page>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue';
import PageHeader from 'src/components/PageHeader.vue';
import { api } from 'src/boot/axios';
import type { LeaderboardProfile, APILeaderboardProfile } from 'src/types/leaderboard';

type SortKey = 'reputation' | 'contribution' | 'referrals';

const sortOptions: SortKey[] = ['reputation', 'contribution', 'referrals'];
const blackPixel = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const currentSort = ref<SortKey>('reputation');
const loading = ref(false);
const errorMessage = ref('');
const users = ref<LeaderboardProfile[]>([]);
let requestId = 0;

const formatValue = (val: number | null | undefined) => {
  if (val == null) return '0';
  const formatted = val.toLocaleString();
  return currentSort.value === 'contribution' ? `${formatted}$` : formatted;
};

const changeSort = (type: SortKey) => {
  if (currentSort.value === type) return;
  currentSort.value = type;
  void fetchLeaderboard();
};

const fetchLeaderboard = async () => {
  const id = ++requestId;
  const sort = currentSort.value;
  loading.value = true;
  errorMessage.value = '';
  try {
    const response = await api.get(`/api/v1/public/leaderboard?limit=50&sort=${sort}`);
    if (!response.data.success || !Array.isArray(response.data.data)) {
      throw new Error('Invalid leaderboard response');
    }
    if (id !== requestId) return;
    users.value = response.data.data.map((item: APILeaderboardProfile) => ({
      username: item.username,
      reputation: item.reputation ?? 0,
      referrals: item.referrals ?? 0,
      contribution: item.contribution ?? 0,
      profilePicture: item.profilePicture || null,
    }));
  } catch (error) {
    if (id !== requestId) return;
    console.error('Leaderboard fetch failed:', error);
    users.value = [];
    errorMessage.value = 'could not load the rankings';
  } finally {
    if (id === requestId) loading.value = false;
  }
};

onMounted(fetchLeaderboard);
</script>

<style scoped>
.leaderboard-page {
  --lb-red: rgb(var(--m-lbRed-rgb, 227 38 38));
  background: rgb(var(--m-bg-rgb, 0 0 0));
  color: var(--dash-text);
}

.leaderboard-page::selection,
.leaderboard-page :deep(::selection) {
  background: rgb(var(--lb-ink-rgb, var(--m-lbRed-rgb, 227 38 38)) / 0.7);
}

.leaderboard-tabs {
  display: flex;
  border: 1px solid var(--dash-border-hover);
}

.leaderboard-tabs button {
  height: calc(var(--ctl-h) - 2px);
  padding: 0 var(--sp-4);
  border: 0;
  background: transparent;
  color: var(--dash-muted);
  font: inherit;
  font-size: var(--fs-md);
  cursor: pointer;
}

.leaderboard-tabs button + button {
  border-left: 1px solid var(--dash-border-hover);
}

.leaderboard-tabs button:hover {
  color: var(--dash-text);
}

.leaderboard-tabs button.is-active {
  background: rgb(var(--lb-ink-rgb, var(--m-lbRed-rgb, 227 38 38)) / 0.16);
  color: var(--dash-text);
}

.leaderboard-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.leaderboard-row {
  display: grid;
  grid-template-columns: 48px minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--sp-3);
  min-height: 60px;
  padding: 0 var(--sp-3);
  border-bottom: 1px solid var(--dash-border);
  transition: background 0.15s ease;
}

.leaderboard-list .leaderboard-row:hover,
.leaderboard-list .leaderboard-row:focus-within {
  background: var(--dash-panel);
}

.leaderboard-rank {
  color: var(--dash-muted);
  font-variant-numeric: tabular-nums;
}

.leaderboard-row:nth-child(-n + 3) .leaderboard-rank {
  color: var(--lb-red);
  font-weight: 600;
}

.leaderboard-user {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: var(--sp-3);
}

.leaderboard-avatar {
  flex: none;
  border: 1px solid var(--dash-border);
}

.leaderboard-user a {
  min-width: 0;
  overflow: hidden;
  color: var(--dash-text);
  font-size: var(--fs-lg);
  text-decoration: none;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.leaderboard-user a:hover {
  color: var(--lb-red);
}

.leaderboard-value {
  font-size: var(--fs-lg);
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.m-empty p {
  margin: 0 0 var(--sp-4);
}

@media (max-width: 640px) {
  .leaderboard-page :deep(.m-page-header) {
    flex-wrap: wrap;
  }

  .leaderboard-page :deep(.m-page-actions),
  .leaderboard-tabs {
    width: 100%;
  }

  .leaderboard-tabs button {
    flex: 1;
    padding: 0;
    font-size: var(--fs-sm);
  }

  .leaderboard-row {
    grid-template-columns: 32px minmax(0, 1fr) auto;
  }
}
</style>
