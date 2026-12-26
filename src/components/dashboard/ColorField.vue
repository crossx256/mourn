<template>
  <div class="m-field">
    <label class="m-label" :for="id">{{ label }}</label>
    <q-input
      :model-value="modelValue"
      :for="id"
      outlined
      square
      dense
      @update:model-value="emit('update:modelValue', String($event ?? ''))"
    >
      <template #prepend>
        <span class="color-field__swatch" :style="{ background: modelValue || 'transparent' }" />
      </template>
      <template #append>
        <q-icon
          name="mdi-eyedropper"
          size="16px"
          class="cursor-pointer"
          role="button"
          :aria-label="`pick ${label}`"
        >
          <q-popup-proxy>
            <q-color
              :model-value="modelValue || ''"
              dark
              @update:model-value="emit('update:modelValue', String($event ?? ''))"
            />
          </q-popup-proxy>
        </q-icon>
      </template>
    </q-input>
  </div>
</template>

<script setup lang="ts">
import { useId } from 'vue';

defineProps<{ label: string; modelValue?: string | null | undefined }>();
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
const id = useId();
</script>

<style scoped>
.color-field__swatch {
  width: 16px;
  height: 16px;
  border: 1px solid var(--dash-border-hover);
}
</style>
