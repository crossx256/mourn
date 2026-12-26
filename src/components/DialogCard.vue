<template>
  <!-- The one popup frame: title bar, scrolling body, button row. Goes directly inside <q-dialog>. -->
  <q-card class="m-dialog" :class="`m-dialog--${size}`" square flat>
    <header class="m-dialog__head">
      <h2 :id="titleId" class="m-dialog__title">{{ title }}</h2>
      <slot name="head" />
      <button
        v-if="!hideClose"
        type="button"
        class="m-dialog__close"
        aria-label="close"
        :disabled="closeDisabled"
        @click="emit('close')"
      >
        <q-icon name="mdi-close" size="18px" />
      </button>
    </header>
    <div class="m-dialog__body" :class="{ 'm-dialog__body--flush': flush }"><slot /></div>
    <footer v-if="$slots.actions" class="m-dialog__foot"><slot name="actions" /></footer>
  </q-card>
</template>

<script setup lang="ts">
withDefaults(
  defineProps<{
    title: string;
    titleId?: string;
    size?: 'sm' | 'md' | 'lg' | 'xl';
    /** Drop the body padding, for lists and previews that run edge to edge. */
    flush?: boolean;
    hideClose?: boolean;
    closeDisabled?: boolean;
  }>(),
  { size: 'sm' },
);
const emit = defineEmits<{ close: [] }>();
</script>
