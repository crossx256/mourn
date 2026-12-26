<template>
  <q-page-container class="auth-page-container">
    <q-page class="auth-page">
      <section class="auth-card" :class="{ 'auth-card--wide': wide }">
        <h1 class="auth-card__title">{{ title }}</h1>
        <slot />
        <footer v-if="$slots.footer" class="auth-card__footer"><slot name="footer" /></footer>
      </section>
    </q-page>
  </q-page-container>
</template>

<script setup lang="ts">
defineProps<{ title: string; wide?: boolean }>();
</script>
