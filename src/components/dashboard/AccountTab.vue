<template>
  <div>
    <!-- Account Stats Section -->
    <q-card flat bordered dark class="dash-card mb-5">
      <q-card-section>
        <div class="dash-section-title">account info</div>

        <dl class="m-facts account-facts">
          <dt>username</dt>
          <dd>{{ dashboardStore.user?.username }}</dd>
          <dt>email</dt>
          <dd>
            {{ dashboardStore.user?.email || 'not set' }}
            <button type="button" class="m-btn m-btn--sm" @click="openEmailDialog">
              {{ dashboardStore.user?.email ? 'change' : 'set' }}
            </button>
          </dd>
          <dt>joined</dt>
          <dd>{{ formattedJoinDate }}</dd>
          <dt>referrals</dt>
          <dd>{{ dashboardStore.user?.referralCount || 0 }}</dd>
          <dt>profile views</dt>
          <dd>{{ dashboardStore.profile.views?.toLocaleString() || 0 }}</dd>
        </dl>
      </q-card-section>
    </q-card>

    <!-- Email Verification Dialog -->
    <q-dialog v-model="showEmailDialog" persistent>
      <DialogCard
        :title="dashboardStore.user?.email ? 'change email' : 'set email'"
        @close="closeEmailDialog"
      >
        <template v-if="!isVerifyingAccountEmail">
          <div class="m-field">
            <label class="m-label" for="acc-email">email</label>
            <q-input
              v-model="accountEmailInput"
              for="acc-email"
              type="email"
              outlined
              square
              dense
              autocomplete="email"
            />
          </div>
          <div class="m-field">
            <label class="m-label" for="acc-pass">current password</label>
            <PasswordInput
              v-model="accountEmailPassword"
              for="acc-pass"
              autocomplete="current-password"
            />
          </div>
        </template>
        <div v-else class="m-field">
          <label class="m-label" for="acc-code">code sent to {{ pendingAccountEmail }}</label>
          <q-input
            v-model="accountEmailCode"
            for="acc-code"
            outlined
            square
            dense
            maxlength="6"
            inputmode="numeric"
            autocomplete="one-time-code"
          />
        </div>
        <p v-if="accountEmailError" class="m-error" role="alert">{{ accountEmailError }}</p>
        <p v-else-if="accountEmailSuccess" class="m-hint" role="status">
          {{ accountEmailSuccess }}
        </p>
        <template #actions>
          <button type="button" class="m-btn" @click="closeEmailDialog">cancel</button>
          <button
            type="button"
            class="m-btn m-btn--primary"
            :disabled="isSubmittingAccountEmail"
            @click="
              isVerifyingAccountEmail
                ? confirmAccountEmailVerification()
                : requestAccountEmailVerification()
            "
          >
            {{ isVerifyingAccountEmail ? 'verify' : 'send code' }}
          </button>
        </template>
      </DialogCard>
    </q-dialog>

    <!-- Security Section -->
    <q-card flat bordered dark class="dash-card mb-5" data-field="security">
      <q-card-section>
        <div class="dash-section-title">password</div>

        <div class="m-setting">
          <div class="m-setting__text">reset by email</div>
          <button
            type="button"
            class="m-btn m-btn--sm"
            :disabled="isRequestingPasswordReset"
            @click="handlePasswordResetRequest"
          >
            send link
          </button>
        </div>
      </q-card-section>
    </q-card>

    <!-- Danger Zone Section -->
    <!-- Personal Invite Tree Section -->
    <q-card flat bordered dark class="dash-card mb-5" data-field="personal-invite-tree">
      <q-card-section>
        <div class="dash-section-title">invite tree</div>
        <UserInviteTree />
      </q-card-section>
    </q-card>

    <q-card flat bordered dark class="dash-card mb-5" data-field="danger-zone">
      <q-card-section>
        <div class="dash-section-title">danger zone</div>
        <div class="m-setting">
          <div class="m-setting__text">
            delete account
            <small>permanent, cannot be undone</small>
          </div>
          <button
            type="button"
            class="m-btn m-btn--sm m-btn--danger"
            @click="showDeleteDialog = true"
          >
            delete
          </button>
        </div>
      </q-card-section>
    </q-card>

    <DeleteAccountModal
      v-model="showDeleteDialog"
      @success="(message) => $q.notify({ type: 'positive', message })"
    />
  </div>
</template>

<script setup lang="ts">
import DialogCard from 'src/components/DialogCard.vue';
import PasswordInput from 'src/components/PasswordInput.vue';
import DeleteAccountModal from './DeleteAccountModal.vue';
import { computed, ref } from 'vue';
import { useDashboardStore } from 'src/stores/dashboard';
import { useAuthStore } from 'src/stores/auth';
import { useQuasar } from 'quasar';
import UserInviteTree from './UserInviteTree.vue';

const $q = useQuasar();
const dashboardStore = useDashboardStore();
const authStore = useAuthStore();

// Dialog state
const showEmailDialog = ref(false);
const isVerifyingAccountEmail = ref(false);
const isSubmittingAccountEmail = ref(false);
const accountEmailInput = ref('');
const accountEmailCode = ref('');
const accountEmailPassword = ref('');
const accountEmailError = ref('');
const accountEmailSuccess = ref('');
const pendingAccountEmail = ref('');
const showDeleteDialog = ref(false);
const isRequestingPasswordReset = ref(false);

// Account info
const formattedJoinDate = computed(() => {
  if (!dashboardStore.user?.createdAt) return 'unknown';
  return new Date(dashboardStore.user.createdAt).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
});

function openEmailDialog() {
  const currentEmail = dashboardStore.user?.email || '';
  showEmailDialog.value = true;
  isVerifyingAccountEmail.value = false;
  accountEmailInput.value = currentEmail;
  accountEmailCode.value = '';
  accountEmailPassword.value = '';
  accountEmailError.value = '';
  accountEmailSuccess.value = '';
  pendingAccountEmail.value = '';
}

function closeEmailDialog() {
  showEmailDialog.value = false;
  isVerifyingAccountEmail.value = false;
  accountEmailInput.value = dashboardStore.user?.email || '';
  accountEmailCode.value = '';
  accountEmailPassword.value = '';
  accountEmailError.value = '';
  accountEmailSuccess.value = '';
  pendingAccountEmail.value = '';
}

async function requestAccountEmailVerification() {
  const email = accountEmailInput.value.trim();

  if (!email || !accountEmailPassword.value) {
    accountEmailError.value = 'enter an email address and your current password';
    return;
  }

  accountEmailError.value = '';
  accountEmailSuccess.value = '';
  isSubmittingAccountEmail.value = true;

  try {
    const result = await dashboardStore.requestAccountEmailVerification(
      email,
      accountEmailPassword.value,
    );

    if (result.success) {
      isVerifyingAccountEmail.value = true;
      pendingAccountEmail.value = email;
      accountEmailCode.value = '';
      accountEmailSuccess.value = 'verification code sent';
    } else {
      accountEmailError.value = result.error || 'failed to send verification code';
    }
  } finally {
    accountEmailPassword.value = '';
    isSubmittingAccountEmail.value = false;
  }
}

async function confirmAccountEmailVerification() {
  if (accountEmailCode.value.trim().length !== 6) {
    accountEmailError.value = 'enter the 6-digit code';
    return;
  }

  accountEmailError.value = '';
  accountEmailSuccess.value = '';
  isSubmittingAccountEmail.value = true;

  try {
    const result = await dashboardStore.confirmAccountEmailVerification(
      accountEmailCode.value.trim(),
    );

    if (result.success) {
      accountEmailSuccess.value = 'email verified';
      setTimeout(() => closeEmailDialog(), 900);
    } else {
      accountEmailError.value = result.error || 'failed to verify email';
    }
  } finally {
    isSubmittingAccountEmail.value = false;
  }
}

async function handlePasswordResetRequest() {
  const email = dashboardStore.user?.email || authStore.user?.email;

  if (!email) {
    $q.notify({
      type: 'negative',
      message: 'add an email address to request a reset link',
    });
    return;
  }

  isRequestingPasswordReset.value = true;

  try {
    await authStore.fetchCsrfToken();
    const result = await dashboardStore.requestPasswordReset(email);

    if (result.success) {
      $q.notify({
        type: 'positive',
        message: 'password reset link sent to your email',
      });
    } else {
      $q.notify({
        type: 'negative',
        message: result.error || 'failed to send reset link',
      });
    }
  } finally {
    isRequestingPasswordReset.value = false;
  }
}
</script>

<style scoped>
.account-facts dd {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--sp-3);
  min-width: 0;
}
</style>
