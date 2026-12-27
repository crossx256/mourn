<template>
  <RegisterPage
    v-if="activationToken || isActivationInvalid"
    :key="activationToken || 'invalid-activation'"
    :activation-token="activationToken"
    :activation-invalid="isActivationInvalid"
  />
  <RegistrationApplicationPage v-else />
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount } from 'vue';
import { useRoute } from 'vue-router';
import RegisterPage from 'src/pages/RegisterPage.vue';
import RegistrationApplicationPage from 'src/pages/RegistrationApplicationPage.vue';
import {
  clearPendingActivationLink,
  pendingActivationLink,
} from 'src/services/mobileActivationLinks';

const route = useRoute();

const queryActivationToken = computed(() => {
  if (route.path !== '/register') return '';
  const token = route.query.token;
  return typeof token === 'string' ? token.trim() : '';
});

const activationToken = computed(() => {
  if (pendingActivationLink.value) return pendingActivationLink.value.token || '';
  return queryActivationToken.value;
});

const isActivationInvalid = computed(() =>
  Boolean(pendingActivationLink.value?.invalid && !pendingActivationLink.value.token),
);

onBeforeUnmount(() => {
  clearPendingActivationLink();
});
</script>
