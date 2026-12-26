<template>
  <AuthCard title="reset password">
    <q-form class="auth-form" @submit.prevent="onSubmit">
      <div class="m-field">
        <label class="m-label" for="password">new password</label>
        <PasswordInput
          v-model="password"
          for="password"
          placeholder="at least 12 characters"
          hide-bottom-space
          autocomplete="new-password"
          :rules="[(val: string) => (!!val && val.length >= 12) || 'at least 12 characters']"
        />
      </div>
      <div class="m-field">
        <label class="m-label" for="confirmPassword">confirm password</label>
        <PasswordInput
          v-model="confirmPassword"
          for="confirmPassword"
          hide-bottom-space
          autocomplete="new-password"
          :rules="[(val: string) => val === password || 'passwords do not match']"
        />
      </div>
      <button type="submit" class="m-btn m-btn--primary" :disabled="loading">
        {{ loading ? 'saving…' : 'reset password' }}
      </button>
    </q-form>
    <template #footer><router-link to="/login">back to login</router-link></template>
  </AuthCard>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useQuasar } from 'quasar';
import AuthCard from 'src/components/AuthCard.vue';
import PasswordInput from 'src/components/PasswordInput.vue';
import { useRouter, useRoute } from 'vue-router';
import { api } from 'boot/axios';
import { useAuthStore } from 'src/stores/auth';

const $q = useQuasar();
const router = useRouter();
const route = useRoute();
const authStore = useAuthStore();

const password = ref('');
const confirmPassword = ref('');
const loading = ref(false);

const token = computed(() => String(route.query.token || '').trim());

async function onSubmit() {
  if (!token.value) {
    $q.notify({ type: 'negative', message: 'invalid reset link' });
    return;
  }

  if (password.value.length < 12) {
    $q.notify({
      type: 'negative',
      message: 'password must be at least 12 characters',
    });
    return;
  }

  if (password.value !== confirmPassword.value) {
    $q.notify({ type: 'negative', message: 'passwords do not match' });
    return;
  }

  loading.value = true;
  try {
    await authStore.fetchCsrfToken();

    await api.post(
      '/api/v1/auth/reset-password',
      {
        token: token.value,
        newPassword: password.value,
      },
      {
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': authStore.csrfToken || '',
        },
      },
    );

    $q.notify({
      type: 'positive',
      message: 'password reset successful, redirecting to login',
      timeout: 2500,
    });

    password.value = '';
    confirmPassword.value = '';
    setTimeout(() => {
      void router.push('/login');
    }, 1200);
  } catch (error) {
    const message = (error as { response?: { data?: { error?: string } } })?.response?.data?.error;
    $q.notify({
      type: 'negative',
      message: message || 'failed to reset password',
    });
  } finally {
    loading.value = false;
  }
}
</script>
