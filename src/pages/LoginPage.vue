<template>
  <AuthCard title="login">
    <q-form class="auth-form" @submit.prevent="onSubmit">
      <input type="hidden" name="_csrf" :value="authStore.csrfToken" />
      <div class="m-field">
        <label class="m-label" for="username">username</label>
        <q-input
          v-model="form.username"
          for="username"
          dense
          outlined
          hide-bottom-space
          autocomplete="username"
          autofocus
          :rules="[(val) => !!val || 'enter your username']"
        />
      </div>
      <div class="m-field">
        <label class="m-label" for="password">password</label>
        <PasswordInput
          v-model="form.password"
          for="password"
          hide-bottom-space
          autocomplete="current-password"
          :rules="[(val: string) => !!val || 'enter your password']"
        />
      </div>
      <q-checkbox
        v-if="isTauri || isCapacitor"
        v-model="stayLoggedIn"
        label="stay logged in"
        dense
      />
      <button type="submit" class="m-btn m-btn--primary" :disabled="loading">
        {{ loading ? 'logging in…' : 'login' }}
      </button>
    </q-form>
    <template #footer>
      <router-link to="/register">register</router-link>
      <router-link :to="{ path: '/register/invite' }">have an invite code?</router-link>
      <router-link to="/forgot-password">forgot password?</router-link>
    </template>
  </AuthCard>
</template>

<script setup lang="ts">
import { ref, reactive, onMounted } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { useAuthStore } from 'src/stores/auth';
import { useQuasar } from 'quasar';
import AuthCard from 'src/components/AuthCard.vue';
import PasswordInput from 'src/components/PasswordInput.vue';
import { useNativeShell } from 'src/composables/useNativeShell';
import { collectClientFingerprint } from 'src/services/clientFingerprint';
import { type LoginCredentials } from 'src/types/auth';

const $q = useQuasar();
const router = useRouter();
const route = useRoute();
const authStore = useAuthStore();
const loading = ref(false);
const stayLoggedIn = ref(false);
// Use the shared native-shell detection: in Tauri v2 the runtime is exposed via
// `window.__TAURI_INTERNALS__` (NOT `window.__TAURI__`, which only exists when
// `app.withGlobalTauri` is enabled). The local check here only tested
// `__TAURI__`, so the "stay logged in" checkbox was hidden in the desktop app.
const { isTauri, isCapacitor } = useNativeShell();
const form = reactive<LoginCredentials>({
  username: '',
  password: '',
});

// Pre-fill username from account switcher query param
onMounted(() => {
  const u = route.query.username;
  if (typeof u === 'string' && u) {
    form.username = u;
  }
});

async function onSubmit() {
  loading.value = true;
  try {
    const fingerprint = await collectClientFingerprint();
    const result = await authStore.login(form, fingerprint, stayLoggedIn.value);

    if (result.success) {
      if (result.verificationRequired) {
        void router.push('/verify-email');
      } else {
        void router.push('/');
      }
    } else {
      $q.notify({ type: 'negative', message: result.error || 'invalid credentials' });
    }
  } catch (err) {
    console.error(err);
    $q.notify({ type: 'negative', message: 'connection failed' });
  } finally {
    loading.value = false;
  }
}
</script>
