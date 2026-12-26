<template>
  <q-page>
    <div class="m-page m-page--narrow calls-page">
      <PageHeader title="calls">
        <q-btn
          flat
          dense
          icon="refresh"
          :aria-label="calls.error ? 'Retry loading call history' : 'Refresh call log'"
          :loading="calls.loading"
          @click="calls.loadHistory(true)"
        />
        <button
          type="button"
          class="m-btn"
          :disabled="!calls.history.length || calls.loading || clearing"
          @click="confirmClear"
        >
          clear log
        </button>
      </PageHeader>

      <p v-if="!calls.supported" class="m-note" role="status">
        voice calls work on windows and android only for now.
      </p>
      <p v-else-if="!calls.enabled" class="m-note" role="status">voice calls are unavailable.</p>
      <p v-if="calls.error" class="m-note" role="alert">{{ calls.error }}</p>

      <CallSettings />

      <h2 class="m-section-title calls-page__log">recent</h2>
      <p v-if="!calls.loading && !calls.error && !calls.history.length" class="m-empty">
        no calls yet
      </p>
      <q-list separator>
        <q-item
          v-for="call in calls.history"
          :key="call.id"
          :clickable="callable(call.linkId)"
          @click="openChat(call.linkId)"
        >
          <q-item-section avatar>
            <q-icon
              :name="call.callerId === auth.user?.id ? 'call_made' : 'call_received'"
              size="18px"
            />
          </q-item-section>
          <q-item-section>
            <q-item-label>{{ label(call) }}</q-item-label>
            <q-item-label caption>
              {{ historyStatus(call, call.callerId !== auth.user?.id) }} ·
              {{ new Date(call.createdAt).toLocaleString()
              }}<template v-if="call.answeredAt && call.endedAt">
                · {{ callDuration(call) }}</template
              >
            </q-item-label>
          </q-item-section>
          <q-item-section side>
            <q-btn flat dense icon="more_vert" aria-label="Call options" @click.stop>
              <q-menu>
                <q-list>
                  <q-item
                    v-close-popup
                    clickable
                    :disable="!calls.canCall || !callable(call.linkId)"
                    @click.stop="calls.dial(call.linkId)"
                  >
                    <q-item-section>call again</q-item-section>
                  </q-item>
                  <q-item v-close-popup clickable :disable="clearing" @click.stop="remove(call.id)">
                    <q-item-section>delete from log</q-item-section>
                  </q-item>
                </q-list>
              </q-menu>
            </q-btn>
          </q-item-section>
        </q-item>
      </q-list>
      <div class="calls-page__more">
        <button
          v-if="calls.hasMore"
          type="button"
          class="m-btn"
          :disabled="calls.loading"
          @click="calls.loadHistory()"
        >
          load older
        </button>
        <q-spinner v-else-if="calls.loading" />
      </div>
    </div>
  </q-page>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import { useQuasar } from 'quasar';
import { useRouter } from 'vue-router';
import { useVaultStore } from 'src/stores/vault';
import { useCallsStore } from 'src/stores/calls';
import { useAuthStore } from 'src/stores/auth';
import { useLinksStore } from 'src/stores/links';
import type { ServerCall } from 'src/calls/types';
import { callDuration, historyStatus } from 'src/components/calls/presentation';
import PageHeader from 'src/components/PageHeader.vue';
import CallSettings from 'src/components/calls/CallSettings.vue';
const calls = useCallsStore();
const auth = useAuthStore();
const links = useLinksStore();
const q = useQuasar();
const clearing = ref(false);
const router = useRouter();
const vault = useVaultStore();
async function openChat(id: string) {
  if (!callable(id)) return;
  const account = auth.user?.id;
  await router.push('/chains');
  if (account && auth.user?.id === account && callable(id)) vault.setActiveLink(id);
}
async function remove(id?: string) {
  if (clearing.value) return;
  clearing.value = true;
  try {
    await calls.clearHistory(id);
  } finally {
    clearing.value = false;
  }
}
function callable(id: string) {
  return links.activeChains.some((link) => link.id === id);
}
function label(call: ServerCall) {
  const link = links.links.find((row) => row.id === call.linkId);
  if (!link) return 'former contact';
  const peer = link.senderId === auth.user?.id ? link.receiver : link.sender;
  return peer.profile?.displayName || peer.username;
}
function confirmClear() {
  q.dialog({
    title: 'clear call log?',
    message: 'removed from your account on all devices. your contacts keep theirs.',
    cancel: true,
    persistent: true,
  }).onOk(() => {
    void remove();
  });
}
watch(
  () => calls.ready,
  (ready) => {
    if (ready) void calls.loadHistory(true);
  },
  { immediate: true },
);
</script>
<style scoped>
.calls-page__log {
  margin-top: var(--sp-6);
}

.calls-page .m-note {
  margin-bottom: var(--sp-4);
}

.calls-page :deep(.q-item__label--caption) {
  color: var(--dash-muted);
}

.calls-page__more {
  display: flex;
  justify-content: center;
  margin-top: var(--sp-4);
}
</style>
