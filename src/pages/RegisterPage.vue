<template>
  <AuthCard v-if="isActivationMode && activationLoading" title="register">
    <p class="m-hint">checking your activation link</p>
    <q-linear-progress indeterminate color="primary" class="q-mt-md" />
  </AuthCard>

  <AuthCard v-else-if="isActivationMode && activationError" title="link not valid">
    <p class="m-note">{{ activationError }}</p>
    <button
      v-if="activationRetryable"
      type="button"
      class="m-btn m-btn--primary"
      :disabled="activationLoading"
      @click="preflightActivation"
    >
      {{ activationLoading ? 'checking…' : 'try again' }}
    </button>
    <template #footer>
      <router-link to="/register" @click.prevent="leaveActivation('/register')"
        >submit an application</router-link
      >
      <router-link to="/login" @click.prevent="leaveActivation('/login')">login</router-link>
    </template>
  </AuthCard>

  <AuthCard v-else title="register">
    <q-form class="auth-form" @submit.prevent="onSubmit">
      <p v-if="activationExpiryLabel" class="m-hint">
        application approved. link expires {{ activationExpiryLabel }}
      </p>
      <p class="m-note">one account per person. duplicates are permanently banned.</p>
      <input type="hidden" name="_csrf" :value="authStore.csrfToken" />

      <div class="m-field">
        <label class="m-label" for="username">username</label>
        <q-input
          v-model="form.username"
          for="username"
          placeholder="lowercase, numbers, - and _"
          dense
          outlined
          hide-bottom-space
          autocomplete="username"
          :rules="[(val) => !!val || 'required', authRules.username]"
        />
      </div>

      <div v-if="!isActivationMode" class="m-field">
        <label class="m-label" for="referralCode">invitation code</label>
        <q-input
          v-model="form.referralCode"
          for="referralCode"
          dense
          outlined
          hide-bottom-space
          :rules="[(val) => !!val || 'required', authRules.referralCode]"
        />
      </div>

      <div class="m-field">
        <label class="m-label" for="email">email (optional)</label>
        <q-input
          v-model="form.email"
          for="email"
          type="email"
          placeholder="for password recovery"
          dense
          outlined
          hide-bottom-space
          autocomplete="email"
          :rules="[authRules.email]"
          @update:model-value="checkEmailWarning"
        />
        <p v-if="showNoEmailWarning" class="m-note" role="status">
          without an email a lost password cannot be recovered.
        </p>
      </div>

      <div class="m-field">
        <label class="m-label" for="password">password</label>
        <PasswordInput
          v-model="form.password"
          for="password"
          placeholder="at least 12 characters"
          hide-bottom-space
          autocomplete="new-password"
          :rules="[(val: string) => !!val || 'required', authRules.password]"
          @focus="onPasswordFocus"
        />
      </div>

      <div class="m-field">
        <label class="m-label" for="confirmPassword">confirm password</label>
        <PasswordInput
          v-model="form.confirmPassword"
          for="confirmPassword"
          hide-bottom-space
          autocomplete="new-password"
          :rules="[
            (val: string) => !!val || 'required',
            (val: string) => val === form.password || 'passwords do not match',
          ]"
        />
      </div>

      <CapCaptcha
        ref="captchaWidget"
        class="self-center"
        :api-endpoint="CAP_API_ENDPOINT"
        @token="captchaToken = $event"
      />

      <button type="submit" class="m-btn m-btn--primary" :disabled="loading">
        {{ loading ? 'creating account…' : 'create account' }}
      </button>
    </q-form>
    <template #footer>
      <router-link v-if="!isActivationMode" to="/register"
        >need an invitation? apply</router-link
      >
      <router-link to="/login">already have an account? login</router-link>
    </template>
  </AuthCard>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from 'src/stores/auth';
import { api } from 'src/boot/axios';
import { authRules } from 'src/utils/validation';
import { useQuasar } from 'quasar';
import AuthCard from 'src/components/AuthCard.vue';
import PasswordInput from 'src/components/PasswordInput.vue';
import { collectClientFingerprint } from 'src/services/clientFingerprint';
import type { RegisterCredentials } from 'src/types/auth';
import type { ApiResponseEnvelope } from 'src/types/api';
import CapCaptcha from 'src/components/security/CapCaptcha.vue';
import { isMobileAuthRuntime } from 'src/services/mobileAuth';
import { clearPendingActivationLink } from 'src/services/mobileActivationLinks';
import { registerMobileBackHandler } from 'src/composables/useAndroidBack';

interface RegisterFormFields {
  username: string;
  referralCode: string;
  email: string;
  password: string;
  confirmPassword: string;
}

interface ActivationPreflightData {
  email: string;
  expiresAt: string;
}

const props = defineProps<{
  activationToken?: string;
  activationInvalid?: boolean;
}>();

const $q = useQuasar();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const CAP_API_ENDPOINT = import.meta.env.VITE_CAP_API_ENDPOINT || '';
const loading = ref(false);
const showNoEmailWarning = ref(false);
const passwordTouched = ref(false);
const captchaToken = ref('');
const captchaWidget = ref<InstanceType<typeof CapCaptcha> | null>(null);
const activationLoading = ref(false);
const activationError = ref('');
const activationRetryable = ref(false);
const activationExpiresAt = ref('');

const activationToken = computed(() => {
  if (props.activationInvalid) return '';
  if (typeof props.activationToken === 'string') return props.activationToken.trim();
  if (route.path !== '/register') return '';
  const token = route.query.token;
  return typeof token === 'string' ? token.trim() : '';
});
const isActivationMode = computed(
  () => Boolean(activationToken.value) || props.activationInvalid === true,
);
const activationExpiryLabel = computed(() => {
  if (!activationExpiresAt.value) return '';
  const expiresAt = new Date(activationExpiresAt.value);
  return Number.isNaN(expiresAt.getTime()) ? '' : expiresAt.toLocaleString();
});

const form = reactive<RegisterFormFields>({
  username: '',
  referralCode: '',
  email: '',
  password: '',
  confirmPassword: '',
});

function checkEmailWarning() {
  showNoEmailWarning.value = passwordTouched.value && (!form.email || form.email.trim() === '');
}

function onPasswordFocus() {
  passwordTouched.value = true;
  checkEmailWarning();
}

function clearCaptchaToken() {
  captchaToken.value = '';
}

async function preflightActivation() {
  activationLoading.value = true;
  activationError.value = '';
  activationRetryable.value = false;
  activationExpiresAt.value = '';

  if (!activationToken.value) {
    activationError.value = 'This activation link is invalid.';
    activationLoading.value = false;
    return;
  }

  try {
    const response = await api.get<ApiResponseEnvelope<ActivationPreflightData>>(
      '/api/v1/registration-applications/activation',
      { params: { token: activationToken.value } },
    );
    const activation = response.data?.data;

    if (response.data?.success !== true || !activation?.email) {
      throw new Error(
        response.data?.error ||
          response.data?.message ||
          'This activation link is invalid or expired.',
      );
    }

    form.email = activation.email;
    activationExpiresAt.value = activation.expiresAt || '';
    activationLoading.value = false;
  } catch (error: unknown) {
    const response = (
      error as {
        response?: { status?: number; data?: { error?: string; message?: string } };
        message?: string;
      }
    )?.response;

    if (!response) {
      activationError.value =
        'could not check your activation link. check your connection and try again.';
      activationRetryable.value = true;
    } else {
      const backendMessage = response.data?.error || response.data?.message;
      activationError.value =
        backendMessage ||
        (response.status === 410
          ? 'This activation link has expired or was already used.'
          : 'This activation link is invalid or expired.');
      activationRetryable.value = (response.status || 0) >= 500;
    }
    activationLoading.value = false;
  }
}

let disposeBackHandler: (() => void) | null = null;

async function leaveActivation(destination: string) {
  clearPendingActivationLink();
  try {
    await router.replace({ path: destination });
  } catch {
    // Navigation failure leaves the current page; the link remains cleared.
  }
}

onMounted(() => {
  if (props.activationInvalid) {
    activationError.value = 'This activation link is invalid.';
    activationLoading.value = false;
  } else if (isActivationMode.value) {
    void preflightActivation();
  }
  if (isMobileAuthRuntime() && isActivationMode.value) {
    disposeBackHandler = registerMobileBackHandler(() => {
      void leaveActivation('/login');
      return true;
    });
  }
});

onBeforeUnmount(() => {
  disposeBackHandler?.();
  disposeBackHandler = null;
  clearCaptchaToken();
});

async function onSubmit() {
  loading.value = true;
  try {
    const fingerprint = await collectClientFingerprint();

    if (!captchaToken.value) {
      $q.notify({ type: 'negative', message: 'please complete the captcha' });
      loading.value = false;
      return;
    }

    const credentials: RegisterCredentials = isActivationMode.value
      ? {
          username: form.username,
          activationToken: activationToken.value,
          email: form.email,
          password: form.password,
          confirmPassword: form.confirmPassword,
        }
      : {
          username: form.username,
          referralCode: form.referralCode,
          email: form.email,
          password: form.password,
          confirmPassword: form.confirmPassword,
        };

    const submittedCaptchaToken = captchaToken.value;
    clearCaptchaToken();
    const result = await authStore.register(credentials, fingerprint, submittedCaptchaToken);

    if (result.success) {
      clearPendingActivationLink();
      if (result.sessionEstablished === false) {
        $q.notify({
          type: 'warning',
          message: 'account created, but automatic sign-in failed. sign in to continue.',
        });
        await router.replace({ path: '/login', query: { username: form.username } });
      } else if (result.verificationRequired) {
        $q.notify({ type: 'positive', message: 'account created successfully' });
        await router.replace('/verify-email');
      } else {
        $q.notify({ type: 'positive', message: 'account created successfully' });
        // Backend creates session on register, redirect to home
        await router.replace('/');
      }
    } else {
      if (
        isActivationMode.value &&
        /expired|already used|no longer available/i.test(result.error || '')
      ) {
        activationError.value = result.error || 'This activation link is expired or already used.';
        activationRetryable.value = false;
      }
      $q.notify({ type: 'negative', message: result.error || 'registration failed' });
      captchaWidget.value?.reset();
    }
  } catch (err) {
    console.error(err);
    captchaWidget.value?.reset();
    $q.notify({ type: 'negative', message: 'connection failed' });
  } finally {
    loading.value = false;
  }
}
</script>
