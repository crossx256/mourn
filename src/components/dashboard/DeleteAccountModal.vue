<template>
  <q-dialog v-model="modelValue" persistent>
    <DialogCard title="delete account" @close="closeModal">
      <p class="m-note">
        permanently deletes your account, profile and all associated data. this cannot be undone.
      </p>
      <div class="m-field">
        <label class="m-label" for="del-user">type your username: {{ username }}</label>
        <q-input
          v-model="confirmUsername"
          for="del-user"
          outlined
          square
          dense
          autocomplete="off"
        />
      </div>
      <div class="m-field">
        <label class="m-label" for="del-pass">password</label>
        <PasswordInput v-model="password" for="del-pass" autocomplete="current-password" />
      </div>
      <p v-if="errorText" class="m-error" role="alert">{{ errorText }}</p>
      <template #actions>
        <button type="button" class="m-btn" @click="closeModal">cancel</button>
        <button
          type="button"
          class="m-btn m-btn--primary"
          :disabled="!canSubmit || isSubmitting"
          @click="handleSubmit"
        >
          {{ isSubmitting ? 'deleting…' : 'delete account' }}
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
import { useRouter } from 'vue-router';

const modelValue = defineModel<boolean>({ default: false });
const emit = defineEmits<{
  (e: 'success', message: string): void;
  (e: 'error', message: string): void;
}>();

const dashboardStore = useDashboardStore();
const router = useRouter();

const username = computed(() => dashboardStore.user?.username || '');

// Form state
const confirmUsername = ref('');
const password = ref('');
const errorText = ref('');
const isSubmitting = ref(false);

const canSubmit = computed(() => {
  return confirmUsername.value === username.value && password.value.length > 0;
});

// Reset form when modal closes
watch(modelValue, (value) => {
  if (!value) {
    confirmUsername.value = '';
    password.value = '';
    errorText.value = '';
  }
});

function closeModal() {
  modelValue.value = false;
}

async function handleSubmit() {
  if (!canSubmit.value || isSubmitting.value) return;

  isSubmitting.value = true;
  errorText.value = '';

  try {
    const result = await dashboardStore.deleteAccount(
      confirmUsername.value,
      password.value,
      'confirm', // The store expects 'confirm' as confirmText
    );
    if (result.success) {
      emit('success', 'account deleted');
      closeModal();
      // Redirect to home page
      void router.push('/');
    } else {
      errorText.value = result.error || 'failed to delete account';
      emit('error', errorText.value);
    }
  } catch (error: unknown) {
    const errorMessage = error instanceof Error ? error.message : 'Failed to delete account';
    errorText.value = errorMessage;
    emit('error', errorMessage);
  } finally {
    isSubmitting.value = false;
  }
}
</script>
