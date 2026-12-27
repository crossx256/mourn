<template>
  <AuthCard v-if="submitted" title="application received" wide>
    <p class="m-prose">
      applications are reviewed once or twice a week. watch your inbox and spam folder for the
      reply.
    </p>
    <template #footer>
      <router-link to="/about">about mourn</router-link>
      <router-link to="/archives">archives</router-link>
      <router-link to="/">home</router-link>
    </template>
  </AuthCard>

  <AuthCard v-else title="apply to mourn" wide>
    <p class="m-note">
      answers cannot be changed after you submit. a rejected application locks you out for 14 days.
    </p>

    <div
      v-if="submissionError"
      ref="submissionErrorRef"
      class="application-error"
      role="alert"
      aria-live="assertive"
      tabindex="-1"
    >
      <strong>not submitted</strong>
      <p>{{ submissionError }}</p>
      <router-link v-if="showRejectionResource" to="/about">
        read about mourn before reapplying
      </router-link>
    </div>

    <q-form
      class="auth-form application-form"
      @submit.prevent="onSubmit"
      @validation-error="onValidationError"
    >
      <input type="hidden" name="_csrf" :value="authStore.csrfToken" />

      <div ref="emailGroupRef" class="m-field">
        <label class="m-label" for="application-email">email</label>
        <q-input
          v-model="form.email"
          for="application-email"
          type="email"
          dense
          outlined
          hide-bottom-space
          maxlength="254"
          autocomplete="email"
          :rules="[requiredRule, authRules.email]"
        />
      </div>

      <div ref="whereLearnedGroupRef" class="m-field">
        <label class="m-label" for="where-learned">1. where did you learn about mourn?</label>
        <q-input
          v-model="form.whereLearned"
          for="where-learned"
          type="textarea"
          autogrow
          outlined
          counter
          :maxlength="LIMITS.whereLearned"
          :rules="[requiredRule, maxLengthRule(LIMITS.whereLearned)]"
        />
      </div>

      <div ref="invitedByGroupRef" class="m-field">
        <label class="m-label" for="invited-by-answer">2. did an active member invite you?</label>
        <p class="m-hint">their username or profile link, so they get the referral</p>
        <q-input
          v-model="form.invitedByAnswer"
          for="invited-by-answer"
          type="textarea"
          autogrow
          outlined
          counter
          :maxlength="LIMITS.invitedByAnswer"
          :rules="[requiredRule, maxLengthRule(LIMITS.invitedByAnswer)]"
        />
      </div>

      <div ref="mournUnderstandingGroupRef" class="m-field">
        <label class="m-label" for="mourn-understanding"
          >3. describe in detail what mourn is and what we aim to accomplish</label
        >
        <p class="m-hint">
          this answer decides most. in your own words, not a summary of the about page
        </p>
        <button
          type="button"
          class="m-btn self-start"
          :disabled="loading"
          @click="openAboutReading"
        >
          <q-icon v-if="aboutRead" name="mdi-check" size="16px" />
          read about mourn
        </button>
        <p id="about-reading-status" class="m-hint" role="status">
          {{ aboutRead ? 'unlocked' : 'read it to the bottom to unlock this answer' }}
        </p>
        <q-input
          v-model="form.mournUnderstanding"
          for="mourn-understanding"
          :disable="!aboutRead"
          aria-describedby="about-reading-status"
          type="textarea"
          autogrow
          outlined
          counter
          :maxlength="LIMITS.mournUnderstanding"
          :rules="[requiredRule, maxLengthRule(LIMITS.mournUnderstanding)]"
        />
      </div>

      <div ref="skillsGroupRef" class="m-field">
        <label class="m-label" for="skills">4. what skills do you have, online or in person?</label>
        <p class="m-hint">be specific</p>
        <q-input
          v-model="form.skills"
          for="skills"
          type="textarea"
          autogrow
          outlined
          counter
          :maxlength="LIMITS.skills"
          :rules="[requiredRule, maxLengthRule(LIMITS.skills)]"
        />
      </div>

      <div ref="backgroundDisclosureGroupRef" class="m-field">
        <label class="m-label" for="background-disclosure"
          >5. any criminal record or past experience we should know about?</label
        >
        <p class="m-hint">an honest “no” is fine. a dishonest omission is not</p>
        <q-input
          v-model="form.backgroundDisclosure"
          for="background-disclosure"
          type="textarea"
          autogrow
          outlined
          counter
          :maxlength="LIMITS.backgroundDisclosure"
          :rules="[requiredRule, maxLengthRule(LIMITS.backgroundDisclosure)]"
        />
      </div>

      <q-checkbox
        v-model="reviewedAnswers"
        dense
        :disable="loading"
        label="i reviewed my answers. they cannot be revised, and a rejection starts a 14-day cooldown."
      />

      <CapCaptcha
        ref="captchaWidget"
        class="self-center"
        :api-endpoint="CAP_API_ENDPOINT"
        @token="captchaToken = $event"
        @error="submissionError = $event"
      />

      <!-- The shell takes the click a disabled button swallows, to say what is still missing. -->
      <div class="submit-button-shell" @click="onSubmitButtonShellClick">
        <button
          id="application-submit-btn"
          type="submit"
          class="m-btn m-btn--primary"
          :disabled="submitDisabled"
        >
          {{ loading ? 'submitting…' : 'submit application' }}
        </button>
      </div>
    </q-form>

    <q-dialog
      v-model="aboutDialogOpen"
      aria-labelledby="about-reading-title"
      @show="onAboutReadingShow"
      @hide="stopAboutReadingObserver"
    >
      <DialogCard
        title="about mourn"
        title-id="about-reading-title"
        size="lg"
        flush
        class="about-reading-dialog"
        @close="aboutDialogOpen = false"
      >
        <div
          ref="aboutReadingRegion"
          class="about-reading-region"
          tabindex="0"
          role="region"
          aria-label="about mourn, required reading"
          @scroll.passive="updateAboutReadingBottom"
        >
          <div ref="aboutReadingContent"><AboutMournContent /></div>
        </div>
        <template #actions>
          <span class="m-hint about-reading-status" role="status">
            {{ aboutReadingAtBottom ? '' : 'scroll to the bottom' }}
          </span>
          <button
            type="button"
            class="m-btn m-btn--primary"
            :disabled="!aboutReadingAtBottom"
            @click="confirmAboutReading"
          >
            i read it
          </button>
        </template>
      </DialogCard>
    </q-dialog>
    <template #footer>
      <router-link :to="{ path: '/register/invite' }"
        >have an invite code? register</router-link
      >
      <router-link to="/login">already have an account? login</router-link>
    </template>
  </AuthCard>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref } from 'vue';
import { useQuasar } from 'quasar';
import { collectClientFingerprint, hashClientFingerprint } from 'src/services/clientFingerprint';
import { useAuthStore } from 'src/stores/auth';
import type { ApiResponseEnvelope } from 'src/types/api';
import { authRules } from 'src/utils/validation';
import AuthCard from 'src/components/AuthCard.vue';
import DialogCard from 'src/components/DialogCard.vue';
import CapCaptcha from 'src/components/security/CapCaptcha.vue';
import AboutMournContent from 'src/components/AboutMournContent.vue';

const LIMITS = {
  whereLearned: 2000,
  invitedByAnswer: 500,
  mournUnderstanding: 8000,
  skills: 4000,
  backgroundDisclosure: 4000,
} as const;

interface RegistrationApplicationResponse {
  message?: string;
  status?: string;
}

type ApplicationErrorKind = 'pending' | 'approved' | 'rejected' | 'generic';

const $q = useQuasar();
const authStore = useAuthStore();
const CAP_API_ENDPOINT = import.meta.env.VITE_CAP_API_ENDPOINT || '';
const loading = ref(false);
const submitted = ref(false);
const submissionError = ref('');
const submissionErrorRef = ref<HTMLElement | null>(null);
const emailGroupRef = ref<HTMLElement | null>(null);
const whereLearnedGroupRef = ref<HTMLElement | null>(null);
const invitedByGroupRef = ref<HTMLElement | null>(null);
const mournUnderstandingGroupRef = ref<HTMLElement | null>(null);
const skillsGroupRef = ref<HTMLElement | null>(null);
const backgroundDisclosureGroupRef = ref<HTMLElement | null>(null);
const showRejectionResource = ref(false);
const captchaToken = ref('');
const captchaWidget = ref<InstanceType<typeof CapCaptcha> | null>(null);
const reviewedAnswers = ref(false);
const aboutRead = ref(false);
const aboutDialogOpen = ref(false);
const aboutReadingAtBottom = ref(false);
const aboutReadingRegion = ref<HTMLElement | null>(null);
const aboutReadingContent = ref<HTMLElement | null>(null);
let aboutReadingObserver: ResizeObserver | null = null;

function updateAboutReadingBottom() {
  const region = aboutReadingRegion.value;
  if (!aboutDialogOpen.value || !region || region.clientHeight <= 0) {
    aboutReadingAtBottom.value = false;
    return;
  }
  aboutReadingAtBottom.value = region.scrollHeight - region.clientHeight - region.scrollTop <= 2;
}

function stopAboutReadingObserver() {
  aboutReadingObserver?.disconnect();
  aboutReadingObserver = null;
  if (typeof window !== 'undefined') {
    window.removeEventListener('resize', updateAboutReadingBottom);
  }
}

function openAboutReading() {
  aboutReadingAtBottom.value = false;
  aboutDialogOpen.value = true;
}

async function onAboutReadingShow() {
  await nextTick();
  if (!aboutDialogOpen.value) return;
  stopAboutReadingObserver();
  const region = aboutReadingRegion.value;
  if (!region) return;
  region.scrollTop = 0;
  region.focus({ preventScroll: true });
  if (typeof ResizeObserver !== 'undefined') {
    aboutReadingObserver = new ResizeObserver(updateAboutReadingBottom);
    aboutReadingObserver.observe(region);
    if (aboutReadingContent.value) aboutReadingObserver.observe(aboutReadingContent.value);
  }
  window.addEventListener('resize', updateAboutReadingBottom);
  updateAboutReadingBottom();
}

async function confirmAboutReading() {
  updateAboutReadingBottom();
  if (!aboutReadingAtBottom.value) return;
  aboutRead.value = true;
  aboutDialogOpen.value = false;
  await nextTick();
  mournUnderstandingGroupRef.value?.querySelector<HTMLTextAreaElement>('textarea')?.focus();
}

const form = reactive({
  email: '',
  whereLearned: '',
  invitedByAnswer: '',
  mournUnderstanding: '',
  skills: '',
  backgroundDisclosure: '',
});

const allFieldsAnswered = computed(() =>
  Object.values(form).every((value) => value.trim().length > 0),
);
const submitDisabled = computed(
  () => loading.value || !aboutRead.value || !reviewedAnswers.value || !allFieldsAnswered.value,
);

const requiredRule = (value: string) => Boolean(value?.trim()) || 'Required';
const maxLengthRule = (max: number) => (value: string) =>
  !value || value.length <= max || `Maximum ${max} characters`;

function clearCaptchaToken() {
  captchaToken.value = '';
}

function resetCaptcha() {
  captchaWidget.value?.reset();
  clearCaptchaToken();
}

function classifyApplicationError(code: string, message: string): ApplicationErrorKind {
  const marker = `${code} ${message}`.toLowerCase();
  if (marker.includes('pending')) return 'pending';
  if (marker.includes('approved')) return 'approved';
  if (marker.includes('rejected') || marker.includes('cooldown')) return 'rejected';
  return 'generic';
}

async function revealSubmissionError(message: string, showResource = false) {
  submissionError.value = message;
  showRejectionResource.value = showResource;
  $q.notify({
    type: 'negative',
    message,
    timeout: 5000,
  });

  await nextTick();
  const errorElement = submissionErrorRef.value;
  if (!errorElement) return;

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  errorElement.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
  errorElement.focus({ preventScroll: true });
}

function findFirstIncompleteField() {
  return [
    { label: 'your email address', value: form.email, element: emailGroupRef.value },
    { label: 'question 1', value: form.whereLearned, element: whereLearnedGroupRef.value },
    { label: 'question 2', value: form.invitedByAnswer, element: invitedByGroupRef.value },
    {
      label: 'question 3',
      value: form.mournUnderstanding,
      element: mournUnderstandingGroupRef.value,
    },
    { label: 'question 4', value: form.skills, element: skillsGroupRef.value },
    {
      label: 'question 5',
      value: form.backgroundDisclosure,
      element: backgroundDisclosureGroupRef.value,
    },
  ].find((field) => field.value.trim().length === 0);
}

async function revealIncompleteField() {
  const field = findFirstIncompleteField();
  if (!field) return false;

  const message = `Complete ${field.label} before submitting.`;
  submissionError.value = message;
  showRejectionResource.value = false;
  $q.notify({ type: 'negative', message, timeout: 5000 });

  await nextTick();
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  field.element?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
  field.element?.querySelector<HTMLElement>('input, textarea')?.focus({ preventScroll: true });
  return true;
}

function onValidationError() {
  if (!aboutRead.value) {
    openAboutReading();
    return;
  }
  void revealIncompleteField();
}

function onSubmitButtonShellClick() {
  if (loading.value) return;
  if (!aboutRead.value) {
    openAboutReading();
    return;
  }
  if (!allFieldsAnswered.value) {
    void revealIncompleteField();
    return;
  }
  if (!reviewedAnswers.value) {
    void revealSubmissionError(
      'Confirm that you reviewed your answers and understand the submission terms before continuing.',
    );
  }
}

async function handleApplicationError(body: ApiResponseEnvelope<RegistrationApplicationResponse>) {
  const backendMessage = body.error || body.message || '';
  const kind = classifyApplicationError(body.code || '', backendMessage);

  const fallbackByKind: Record<ApplicationErrorKind, string> = {
    pending: 'Your application is already pending. We review applications once or twice a week.',
    approved: 'This application was already approved. Use the activation link sent by Mourn.',
    rejected: 'You cannot submit another application until the 14-day cooldown has ended.',
    generic: 'Application submission failed. Check your answers and try again.',
  };

  resetCaptcha();
  await revealSubmissionError(backendMessage || fallbackByKind[kind], kind === 'rejected');
}

async function onSubmit() {
  submissionError.value = '';
  showRejectionResource.value = false;

  if (!aboutRead.value) {
    openAboutReading();
    return;
  }

  if (await revealIncompleteField()) return;

  if (!reviewedAnswers.value) {
    await revealSubmissionError(
      'Confirm that you reviewed your answers and understand the submission terms before continuing.',
    );
    return;
  }

  loading.value = true;

  try {
    if (!captchaToken.value) {
      await revealSubmissionError('Complete the captcha before submitting.');
      return;
    }

    const fingerprint = await collectClientFingerprint();
    const deviceFingerprint = await hashClientFingerprint(fingerprint);

    const submittedCaptchaToken = captchaToken.value;
    clearCaptchaToken();
    const response = await authStore.postWithFreshCsrf<
      ApiResponseEnvelope<RegistrationApplicationResponse>
    >(
      '/api/v1/registration-applications',
      {
        email: form.email.trim(),
        whereLearned: form.whereLearned.trim(),
        invitedByAnswer: form.invitedByAnswer.trim(),
        mournUnderstanding: form.mournUnderstanding.trim(),
        skills: form.skills.trim(),
        backgroundDisclosure: form.backgroundDisclosure.trim(),
        ...(deviceFingerprint ? { deviceFingerprint } : {}),
        captchaProvider: 'cap',
        captchaToken: submittedCaptchaToken,
      },
      { 'Content-Type': 'application/json' },
    );

    if (response.data?.success !== true) {
      await handleApplicationError(response.data);
      return;
    }

    submitted.value = true;
  } catch (error: unknown) {
    const body = (
      error as { response?: { data?: ApiResponseEnvelope<RegistrationApplicationResponse> } }
    )?.response?.data;

    if (body) {
      await handleApplicationError(body);
    } else {
      resetCaptcha();
      await revealSubmissionError('Connection failed. Your application was not submitted.');
    }
  } finally {
    loading.value = false;
  }
}

onBeforeUnmount(() => {
  stopAboutReadingObserver();
  clearCaptchaToken();
});
</script>

<style scoped lang="scss">
.application-form {
  gap: var(--sp-5);
  margin-top: var(--sp-5);
}

.application-error {
  margin-top: var(--sp-4);
  padding: var(--sp-4);
  border: 1px solid var(--primary);
  outline: none;

  p {
    margin: var(--sp-1) 0 0;
  }
  a {
    color: var(--primary);
  }
}

.submit-button-shell .m-btn:disabled {
  pointer-events: none;
}

.about-reading-dialog {
  height: 85vh;

  :deep(.m-dialog__body) {
    overflow: hidden;
  }
}

.about-reading-region {
  flex: 1 1 0;
  min-height: 0;
  padding: var(--sp-5);
  overflow-y: auto;
  overscroll-behavior: contain;
}

.about-reading-status {
  margin: auto auto auto 0;
}
</style>
