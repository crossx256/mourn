<template>
  <AuthCard title="forgot password">
    <q-form class="auth-form" @submit.prevent="onSubmit">
      <div class="m-field">
        <label class="m-label" for="email">email</label>
        <q-input
          v-model="email"
          for="email"
          type="email"
          dense
          outlined
          square
          hide-bottom-space
          autocomplete="email"
          autofocus
          :rules="[(val) => !!val || 'enter your email']"
        />
      </div>
      <button type="submit" class="m-btn m-btn--primary" :disabled="loading">
        {{ loading ? 'sending…' : 'send reset link' }}
      </button>
    </q-form>
    <template #footer><router-link to="/login">back to login</router-link></template>
  </AuthCard>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { useQuasar } from 'quasar';
import AuthCard from 'src/components/AuthCard.vue';
import { api } from 'boot/axios';
import { useAuthStore } from 'src/stores/auth';

const $q = useQuasar();
const authStore = useAuthStore();

const email = ref('');
const loading = ref(false);

async function onSubmit() {
  if (!email.value.trim()) return;

  loading.value = true;
  try {
    await authStore.fetchCsrfToken();
    await api.post(
      '/api/v1/auth/request-password-reset',
      { email: email.value.trim() },
      {
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': authStore.csrfToken || '',
        },
      },
    );

    $q.notify({
      type: 'positive',
      message: 'if this email exists, a reset link has been sent',
    });
    email.value = '';
  } catch {
    $q.notify({
      type: 'negative',
      message: 'unable to process reset request right now',
    });
  } finally {
    loading.value = false;
  }
}
</script>
