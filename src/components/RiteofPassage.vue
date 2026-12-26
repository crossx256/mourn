<template>
  <q-dialog v-model="showTerms" persistent>
    <DialogCard title="terms of passage" size="lg" hide-close>
      <section v-for="section in mainSections" :key="section.title">
        <h3 class="m-section-title">{{ section.title }}</h3>
        <p>{{ section.body }}</p>
      </section>
      <p class="m-note">
        by checking the box below, you also agree to the
        <a href="/terms" target="_blank">full legal protocol</a>, including specific jurisdiction,
        XMR payment terms, and binding arbitration.
      </p>
      <template #actions>
        <q-checkbox
          v-model="accepted"
          dense
          class="rite-accept"
          label="I accept the weight of these words."
        />
        <button
          type="button"
          class="m-btn m-btn--primary"
          :disabled="!accepted || loading"
          @click="confirmTerms"
        >
          {{ loading ? 'entering…' : 'enter' }}
        </button>
      </template>
    </DialogCard>
  </q-dialog>
</template>

<script setup lang="ts">
import DialogCard from 'src/components/DialogCard.vue';
import { ref } from 'vue';
import { api } from 'boot/axios';
import { useQuasar } from 'quasar';
import { useAuthStore } from 'src/stores/auth';

const $q = useQuasar();
const authStore = useAuthStore();
const showTerms = ref(true);
const accepted = ref(false);
const loading = ref(false);
const mainSections = [
  {
    title: 'Your Data',
    body: 'We collect minimal account and usage data only to operate MOURN. We don’t sell your data and we don’t share it for advertising, profiling, or marketing. Server logs are stored for up to 7 days and then deleted. Our goal is to minimize or fully remove IP logging in the future.',
  },
  {
    title: 'Conduct',
    body: 'Do not break the law; do not break the machine. We reserve the right to exile any user that threatens the ecosystem without warning or explanation.',
  },
  {
    title: 'The Veil',
    body: 'Access is a privilege reserved for those 16 years or older. If you are under 18, you confirm you have permission from a parent or legal guardian. You navigate MOURN at your own peril.',
  },
  {
    title: 'Traces',
    body: 'Cookies and analytics are the breadcrumbs required to keep the website functional. By stepping forward, you accept the digital trail you leave behind.',
  },
  {
    title: 'Liability',
    body: 'Use MOURN at your own risk. The service is provided “as is” without warranties. For paid users, our total liability is capped at the amount you actually paid to access MOURN. Free users have a $0 liability cap.',
  },
];

const confirmTerms = async () => {
  loading.value = true;
  try {
    const csrfRes = await api.get('/api/v1/auth/csrf');
    const token = csrfRes.data.csrfToken;

    await api.post(
      '/api/v1/auth/accept-terms',
      {},
      {
        headers: { 'x-csrf-token': token },
      },
    );

    await authStore.checkSession();
    showTerms.value = false;
  } catch (err: unknown) {
    interface AxiosError {
      response?: {
        data?: {
          error?: string;
        };
      };
    }

    const message =
      (typeof err === 'object' &&
        err !== null &&
        'response' in err &&
        (err as AxiosError).response?.data?.error) ||
      'The machine refused your oath.';
    $q.notify({ color: 'negative', message, icon: 'mdi-alert-octagon' });
  } finally {
    loading.value = false;
  }
};
</script>

<style scoped>
.rite-accept {
  flex: 1 1 auto;
}
</style>
