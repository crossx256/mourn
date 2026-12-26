<template>
  <header class="m-page-header">
    <router-link :to="back" class="m-page-back" :aria-label="backLabel">
      <q-icon name="mdi-arrow-left" />
    </router-link>
    <h1 class="m-page-title">{{ title }}</h1>
    <div v-if="$slots.default" class="m-page-actions"><slot /></div>
  </header>
</template>

<script setup lang="ts">
withDefaults(defineProps<{ title: string; back?: string; backLabel?: string }>(), {
  back: '/',
  backLabel: 'back to home',
});
</script>
