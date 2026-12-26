<template>
  <q-page>
    <div class="m-page m-page--narrow">
      <PageHeader title="payment" back="/dashboard" back-label="back to dashboard" />

      <div class="payment">
        <section class="m-card">
          <h2 class="m-section-title">plan</h2>
          <q-select
            v-model="selectedPlanId"
            :options="planOptions"
            emit-value
            map-options
            dense
            outlined
            dark
            options-dark
            aria-label="plan"
          >
            <template #prepend><q-icon :name="selectedPlan.icon" size="18px" /></template>
          </q-select>
          <p class="m-prose payment-note">
            No ads and no data sales. Donations keep the servers running.
          </p>
        </section>

        <div v-if="methodsLoading" class="m-empty">loading payment options…</div>

        <p v-else-if="loadFailed" class="m-empty">
          couldn't load the payment options. refresh, or ask on
          <a href="https://discord.gg/sGp8A3nfKj" target="_blank" rel="noopener noreferrer"
            >discord</a
          >.
        </p>

        <template v-else>
          <!-- payment rails: most private -> least private -->
          <section v-for="rail in rails" :key="rail.key" class="m-card">
            <div class="payment-rail__head">
              <q-icon :name="rail.icon" size="20px" class="text-primary" />
              <h2 class="m-section-title">{{ rail.title }}</h2>
              <span class="payment-rail__tier" :class="rail.tierClass">{{ rail.tier }}</span>
            </div>

            <p class="m-prose">{{ rail.privacyNote }}</p>

            <p v-if="rail.networkNote" class="payment-warning" role="note">
              <q-icon name="mdi-alert-outline" size="16px" />
              <span>{{ rail.networkNote }}</span>
            </p>

            <!-- ── address rails: monero / bitcoin / ethereum ── -->
            <template v-if="rail.key !== 'fiat'">
              <template v-if="rail.address">
                <div class="payment-address">{{ rail.address }}</div>
                <div class="payment-actions">
                  <button
                    type="button"
                    class="m-btn m-btn--primary"
                    @click="copyValue(rail.address, rail.key)"
                  >
                    <q-icon name="mdi-content-copy" size="16px" />
                    {{ copiedKey === rail.key ? 'copied' : 'copy address' }}
                  </button>
                  <a v-if="rail.key === 'xmr'" :href="moneroUri(rail.address)" class="m-btn">
                    open in wallet
                  </a>
                </div>
              </template>
              <p v-else class="m-prose">no address configured yet.</p>

              <!-- monero gets the from-zero walkthrough -->
              <q-expansion-item
                v-if="rail.key === 'xmr'"
                dense
                label="never used crypto before?"
                class="payment-guide"
              >
                <ol class="m-prose">
                  <li>
                    install a monero wallet: <strong>Cake Wallet</strong> (iPhone, Android) or
                    <strong>Feather</strong> (Windows, Linux).
                  </li>
                  <li>
                    buy a little bitcoin, eth or usdt with a card, then swap it to monero inside the
                    wallet.
                  </li>
                  <li>send it to the address above, then paste the transaction id below.</li>
                </ol>
              </q-expansion-item>
            </template>

            <!-- ── fiat: card / paypal / ko-fi ── -->
            <a
              v-else-if="rail.receiveLink"
              :href="rail.receiveLink"
              target="_blank"
              rel="noopener noreferrer"
              class="m-btn m-btn--primary"
            >
              <q-icon name="mdi-open-in-new" size="16px" />
              continue to payment
            </a>
            <p v-else class="m-prose">no payment link configured yet.</p>
          </section>
        </template>

        <!-- Proof of payment -->
        <section v-if="showProof" class="m-card">
          <h2 class="m-section-title">proof of payment</h2>

          <p v-if="!isLoggedIn" class="m-prose">
            <router-link to="/login">log in</router-link> to submit your transaction id.
          </p>

          <div v-else class="m-stack">
            <q-select
              v-model="proofMethod"
              :options="methodOptions"
              emit-value
              map-options
              dense
              outlined
              dark
              options-dark
              aria-label="payment method used"
            />
            <q-input
              v-model="txHash"
              outlined
              dense
              dark
              placeholder="transaction id (tx hash)"
              aria-label="transaction id"
            />
            <q-input
              v-model="userNote"
              outlined
              dense
              dark
              :placeholder="userNotePlaceholder"
              aria-label="mourn username"
            />
            <div>
              <button
                type="button"
                class="m-btn m-btn--primary"
                :disabled="submitting || !txHash.trim() || (isUserNoteRequired && !userNote.trim())"
                @click="submitProof"
              >
                {{ submitting ? 'submitting…' : 'submit proof' }}
              </button>
            </div>
            <p class="m-prose">Payments are verified by hand, then your account is upgraded.</p>
          </div>
        </section>
      </div>
    </div>
  </q-page>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useMeta, useQuasar } from 'quasar';
import PageHeader from 'src/components/PageHeader.vue';
import { api } from 'boot/axios';
import { useAuthStore } from 'src/stores/auth';

useMeta({
  title: 'payment — mourn',
  meta: {
    description: {
      name: 'description',
      content:
        'Support mourn — pay with Monero, Bitcoin, Ethereum, or card. Pick your own privacy level.',
    },
  },
});

const $q = useQuasar();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();

type RailKey = 'xmr' | 'btc' | 'eth' | 'fiat';

type PaymentMethodConfig = {
  key: RailKey;
  enabled: boolean;
  address: string | null;
  receiveLink: string | null;
};

type RailDisplay = {
  key: RailKey;
  title: string;
  icon: string;
  tier: string;
  tierClass: string;
  privacyNote: string;
  networkNote: string;
  address: string | null;
  receiveLink: string | null;
};

// Rendering order is fixed: most private first, most convenient last. Copy lives
// here; the backend owns only the key, the enabled flag and the address/link.
// No address is hardcoded anywhere — admin -> donations is the single source.
const RAIL_META: Record<RailKey, Omit<RailDisplay, 'address' | 'receiveLink' | 'key'>> = {
  xmr: {
    title: 'monero (xmr)',
    icon: 'mdi-shield-lock-outline',
    tier: 'maximum privacy',
    tierClass: 'text-primary',
    privacyNote: 'No bank or processor can see, reverse or trace it.',
    networkNote: '',
  },
  btc: {
    title: 'bitcoin (btc)',
    icon: 'mdi-currency-btc',
    tier: 'high privacy',
    tierClass: 'text-dash-warning',
    privacyNote: 'No processor holds your identity, but the ledger is public.',
    networkNote: 'bitcoin network only. sending on any other chain means lost funds.',
  },
  eth: {
    title: 'ethereum (eth)',
    icon: 'mdi-ethereum',
    tier: 'high privacy',
    tierClass: 'text-dash-warning',
    privacyNote: 'No processor holds your identity, but the ledger is public.',
    networkNote:
      'ethereum mainnet only. gas fees apply — and sending on another network means extra recovery steps, so check before you send.',
  },
  fiat: {
    title: 'card / paypal / ko-fi',
    icon: 'mdi-credit-card-outline',
    tier: 'medium privacy',
    tierClass: 'text-dash-muted',
    privacyNote: 'The payment processor learns some details about you.',
    networkNote: '',
  },
};

const RAIL_ORDER: RailKey[] = ['xmr', 'btc', 'eth', 'fiat'];

const methods = ref<PaymentMethodConfig[]>([]);
const methodsLoading = ref(true);
const loadFailed = ref(false);

const rails = computed<RailDisplay[]>(() => {
  const byKey = new Map(methods.value.map((method) => [method.key, method]));
  return RAIL_ORDER.filter((key) => byKey.get(key)?.enabled).map((key) => {
    const method = byKey.get(key)!;
    return {
      key,
      ...RAIL_META[key],
      address: method.address,
      receiveLink: method.receiveLink,
    };
  });
});

const showProof = computed(() => rails.value.some((rail) => rail.key === 'xmr'));

async function loadMethods() {
  methodsLoading.value = true;
  loadFailed.value = false;
  try {
    const response = await api.get('/api/v1/public/payment-methods');
    const list = (response.data?.data?.methods || []) as PaymentMethodConfig[];
    methods.value = list;
  } catch {
    // Deliberately show nothing rather than a guessed address: this page moves
    // money, and a stale hardcoded address is worse than an honest error.
    methods.value = [];
    loadFailed.value = true;
  } finally {
    methodsLoading.value = false;
  }
}

onMounted(loadMethods);

const moneroUri = (address: string) => `monero:${encodeURIComponent(address)}`;

const copiedKey = ref<RailKey | null>(null);

async function copyValue(value: string | null, key: RailKey) {
  if (!value) return;
  try {
    await navigator.clipboard.writeText(value);
    copiedKey.value = key;
    setTimeout(() => {
      if (copiedKey.value === key) copiedKey.value = null;
    }, 2000);
  } catch {
    $q.notify({ type: 'negative', message: 'failed to copy' });
  }
}

// --- plan selection (unchanged) ---

const txHash = ref('');
const userNote = ref('');
const proofMethod = ref<RailKey>('xmr');
const submitting = ref(false);

const isLoggedIn = computed(() => authStore.isLoggedIn);

// Only the rails a donor can paste a txid for — a card payment arrives through the
// processor and never reaches this form.
const methodOptions = computed(() =>
  rails.value
    .filter((rail) => rail.key !== 'fiat')
    .map((rail) => ({ label: rail.title, value: rail.key })),
);

interface PlanInfo {
  id: string;
  label: string;
  price: string;
  period: string;
  icon: string;
}

const planMap: Record<string, PlanInfo> = {
  monthly: {
    id: 'monthly',
    label: 'monthly',
    price: '4',
    period: '/mo',
    icon: 'mdi-calendar-month',
  },
  yearly: {
    id: 'yearly',
    label: 'yearly',
    price: '40',
    period: '/yr',
    icon: 'mdi-star-four-points',
  },
  lifetime: {
    id: 'lifetime',
    label: 'lifetime',
    price: '110',
    period: ' once',
    icon: 'mdi-infinity',
  },
  contribution: {
    id: 'contribution',
    label: 'general contribution',
    price: 'custom',
    period: '',
    icon: 'mdi-heart-flash',
  },
};

const planOptions = Object.values(planMap).map((plan) => ({
  label:
    plan.id === 'contribution'
      ? `${plan.label} — ${plan.price}`
      : `${plan.label} — $${plan.price}${plan.period}`,
  value: plan.id,
}));

const initialPlanId = (() => {
  const planQuery = route.query.plan as string | undefined;
  return planQuery && planMap[planQuery] ? planQuery : 'monthly';
})();

const selectedPlanId = ref<string>(initialPlanId);

const selectedPlan = computed<PlanInfo>(() => planMap[selectedPlanId.value] ?? planMap.monthly!);
const isContributionPlan = computed(() => selectedPlanId.value === 'contribution');
const isUserNoteRequired = computed(() => !isContributionPlan.value);

const userNotePlaceholder = computed(() => {
  if (isContributionPlan.value) return 'your mourn username (optional note)';
  return 'your mourn username (required for donor status)';
});

watch(
  () => selectedPlanId.value,
  (planId) => {
    void router.replace({ query: { ...route.query, plan: planId } });
  },
);

async function submitProof() {
  if (!txHash.value.trim()) return;
  if (isUserNoteRequired.value && !userNote.value.trim()) {
    $q.notify({
      type: 'negative',
      message: 'mourn username is required to become a donor',
    });
    return;
  }

  submitting.value = true;
  try {
    // Writes need the CSRF token. On web it rides in a cookie that this session may
    // not have touched yet, so ask for it before the first submission.
    if (!authStore.csrfToken) await authStore.fetchCsrfToken();

    await api.post(
      '/api/v1/payments/proof',
      {
        txid: txHash.value.trim(),
        method: proofMethod.value,
        plan: selectedPlanId.value,
        memo: userNote.value.trim() || null,
      },
      { headers: { 'X-CSRF-Token': authStore.csrfToken } },
    );

    $q.notify({
      type: 'positive',
      message: "proof submitted — we'll verify and upgrade your account shortly.",
      timeout: 5000,
    });

    txHash.value = '';
    userNote.value = '';
  } catch (error) {
    const response = (error as { response?: { status?: number; data?: { error?: string } } })
      ?.response;

    if (response?.status === 401) {
      $q.notify({
        type: 'negative',
        message: 'your session expired, log in again and resubmit',
      });
      return;
    }

    // 409 (already submitted) and 400 (bad txid) both carry a specific, safe
    // message from the API — show it rather than a generic failure.
    $q.notify({
      type: 'negative',
      message: response?.data?.error || 'could not submit your proof, try again in a moment',
    });
  } finally {
    submitting.value = false;
  }
}
</script>

<style scoped>
.payment {
  display: flex;
  flex-direction: column;
  gap: var(--sp-4);
}

.payment p {
  margin: 0;
}

.payment a:not(.m-btn) {
  color: var(--primary);
}

.payment-note {
  margin-top: var(--sp-3) !important;
}

.payment-rail__head {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  margin-bottom: var(--sp-2);
}

.payment-rail__head h2 {
  margin: 0;
}

.payment-rail__tier {
  margin-left: auto;
  font-size: var(--fs-sm);
}

.payment-warning {
  display: flex;
  gap: var(--sp-2);
  padding-top: var(--sp-3);
  color: var(--dash-warning);
  font-size: var(--fs-sm);
}

.payment-warning .q-icon {
  margin-top: 1px;
  flex: none;
}

.payment-address {
  margin-top: var(--sp-4);
  padding: var(--sp-3);
  border: 1px solid var(--dash-border);
  background: var(--dash-bg);
  color: var(--dash-text);
  font-size: var(--fs-sm);
  overflow-wrap: anywhere;
  user-select: all;
}

.payment-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-2);
  margin-top: var(--sp-3);
}

.payment a.m-btn--primary {
  margin-top: var(--sp-4);
}

.payment-guide {
  margin-top: var(--sp-4);
  border: 1px solid var(--dash-border);
}

.payment-guide ol {
  margin: 0;
  padding: var(--sp-2) var(--sp-4) var(--sp-4) var(--sp-6);
}

.payment-guide strong {
  color: var(--dash-text);
  font-weight: 600;
}
</style>
