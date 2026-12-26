<template>
  <q-dialog v-model="modelValue" persistent>
    <DialogCard title="change password" @close="closeModal">
      <div class="m-field">
        <label class="m-label" for="pw-current">current password</label>
        <PasswordInput v-model="currentPassword" for="pw-current" autocomplete="current-password" />
      </div>
      <div class="m-field">
        <label class="m-label" for="pw-new">new password</label>
        <PasswordInput v-model="newPassword" for="pw-new" autocomplete="new-password" />
        <span class="m-hint"
          >at least 12 characters<template v-if="newPassword">
            · {{ passwordStrengthText }}</template
          ></span
        >
      </div>
      <div class="m-field">
        <label class="m-label" for="pw-confirm">confirm new password</label>
        <PasswordInput v-model="confirmPassword" for="pw-confirm" autocomplete="new-password" />
        <p v-if="confirmPassword && confirmPassword !== newPassword" class="m-error">
          passwords do not match
        </p>
      </div>
      <template #actions>
        <button type="button" class="m-btn" @click="closeModal">cancel</button>
        <button
          type="button"
          class="m-btn m-btn--primary"
          :disabled="!canSubmit || isSubmitting"
          @click="handleSubmit"
        >
          {{ isSubmitting ? 'saving…' : 'change password' }}
        </button>
      </template>
    </DialogCard>
  </q-dialog>
</template>

<script setup lang="ts">
import DialogCard from 'src/components/DialogCard.vue';
import PasswordInput from 'src/components/PasswordInput.vue';
import { ref, computed, watch } from 'vue';
import { useDashboardStore } from 'src/stores/dashboard';

const modelValue = defineModel<boolean>({ default: false });
const emit = defineEmits<{
  (e: 'success', message: string): void;
  (e: 'error', message: string): void;
}>();

const dashboardStore = useDashboardStore();

// Form state
const currentPassword = ref('');
const newPassword = ref('');
const confirmPassword = ref('');
const isSubmitting = ref(false);

// Password strength calculation
const passwordStrength = computed(() => {
  const password = newPassword.value;
  if (!password) return 0;

  let strength = 0;

  // Length checks
  if (password.length >= 8) strength += 25;
  if (password.length >= 12) strength += 15;

  // Character variety
  if (/[a-z]/.test(password)) strength += 15;
  if (/[A-Z]/.test(password)) strength += 15;
  if (/[0-9]/.test(password)) strength += 15;
  if (/[^a-zA-Z0-9]/.test(password)) strength += 15;

  return Math.min(100, strength);
});

const passwordStrengthText = computed(() => {
  const strength = passwordStrength.value;
  if (strength < 30) return 'weak';
  if (strength < 60) return 'fair';
  if (strength < 80) return 'good';
  return 'strong';
});

const canSubmit = computed(() => {
  return (
    currentPassword.value.length > 0 &&
    newPassword.value.length >= 12 &&
    newPassword.value === confirmPassword.value
  );
});

// Reset form when modal closes
watch(modelValue, (value) => {
  if (!value) {
    currentPassword.value = '';
    newPassword.value = '';
    confirmPassword.value = '';
  }
});

function closeModal() {
  modelValue.value = false;
}

async function handleSubmit() {
  if (!canSubmit.value || isSubmitting.value) return;

  isSubmitting.value = true;

  try {
    const result = await dashboardStore.changePassword(currentPassword.value, newPassword.value);
    if (!result.success) {
      emit('error', result.error || 'Failed to change password');
      return;
    }
    emit('success', 'Password changed successfully');
    closeModal();
  } catch (error: unknown) {
    const errorMessage = error instanceof Error ? error.message : 'Failed to change password';
    emit('error', errorMessage);
  } finally {
    isSubmitting.value = false;
  }
}
</script>
