<template>
  <AuthCard title="verify email">
    <q-form class="auth-form" @submit.prevent="onSubmit">
      <div class="m-field">
        <label class="m-label" for="code">6-digit code from your email</label>
        <q-input
          v-model="code"
          for="code"
          type="text"
          inputmode="numeric"
          dense
          outlined
          square
          hide-bottom-space
          maxlength="6"
          autocomplete="one-time-code"
          autofocus
          :rules="[(val) => (!!val && val.length === 6) || 'enter all 6 digits']"
          @update:model-value="
            code = String(code)
              .replace(/[^0-9]/g, '')
              .slice(0, 6)
          "
        />
      </div>
      <button type="submit" class="m-btn m-btn--primary" :disabled="loading">
        {{ loading ? 'verifying…' : 'verify' }}
      </button>
    </q-form>
    <template #footer><router-link to="/login">back to login</router-link></template>
  </AuthCard>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { useQuasar } from 'quasar';
import AuthCard from 'src/components/AuthCard.vue';
import { useRouter } from 'vue-router';
import { api } from 'boot/axios';
import { useAuthStore } from 'src/stores/auth';

const $q = useQuasar();
const router = useRouter();
const authStore = useAuthStore();

const code = ref('');
const loading = ref(false);

async function onSubmit() {
  if (code.value.trim().length !== 6) {
    $q.notify({ type: 'negative', message: 'enter the 6-digit code' });
    return;
  }

  loading.value = true;
  try {
    await authStore.fetchCsrfToken();
    const { data } = await api.post(
      '/api/v1/auth/verify-email-code',
      { code: code.value.trim() },
      {
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': authStore.csrfToken || '',
        },
      },
    );

    if (data?.success) {
      $q.notify({
        type: 'positive',
        message: 'email verified successfully',
      });
      code.value = '';
      setTimeout(() => {
        void router.push('/dashboard');
      }, 1000);
      return;
    }

    throw new Error(data?.error || 'verification failed');
  } catch (error) {
    const message = (error as { response?: { data?: { error?: string } } })?.response?.data?.error;
    $q.notify({
      type: 'negative',
      message: message || 'failed to verify email',
    });
  } finally {
    loading.value = false;
  }
}
</script>
