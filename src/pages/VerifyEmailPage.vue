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
      <p v-if="sessionExpired" class="m-note">
        your session expired. sign in again, then enter a new verification code.
      </p>
      <button type="submit" class="m-btn m-btn--primary" :disabled="loading">
        {{ loading ? 'verifying…' : 'verify' }}
      </button>
    </q-form>
    <template #footer><router-link to="/login">back to login</router-link></template>
  </AuthCard>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue';
import { useQuasar } from 'quasar';
import AuthCard from 'src/components/AuthCard.vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from 'src/stores/auth';

const $q = useQuasar();
const router = useRouter();
const authStore = useAuthStore();

const code = ref('');
const loading = ref(false);
const sessionExpired = ref(false);
let redirectTimer: ReturnType<typeof setTimeout> | null = null;

onBeforeUnmount(() => {
  if (redirectTimer) clearTimeout(redirectTimer);
  redirectTimer = null;
});

async function onSubmit() {
  if (code.value.trim().length !== 6) {
    $q.notify({ type: 'negative', message: 'enter the 6-digit code' });
    return;
  }

  loading.value = true;
  sessionExpired.value = false;
  try {
    const result = await authStore.verifyEmailCode(code.value.trim());
    if (!result.success) {
      sessionExpired.value = Boolean(result.sessionExpired);
      $q.notify({
        type: 'negative',
        message: result.error || 'failed to verify email',
      });
      return;
    }

    $q.notify({
      type: 'positive',
      message: 'email verified successfully',
    });
    code.value = '';
    const destination = result.reauthenticationRequired ? '/login' : '/dashboard';
    redirectTimer = setTimeout(() => {
      redirectTimer = null;
      void router.replace(destination);
    }, 1000);
  } catch {
    $q.notify({
      type: 'negative',
      message: 'connection failed. try again.',
    });
  } finally {
    loading.value = false;
  }
}
</script>
