<template>
  <q-input v-model="model" :type="visible ? 'text' : 'password'" dense outlined square>
    <template #append>
      <button
        type="button"
        class="m-field-toggle"
        tabindex="-1"
        :aria-label="visible ? 'hide password' : 'show password'"
        @click="visible = !visible"
      >
        <q-icon :name="visible ? 'mdi-eye' : 'mdi-eye-off'" size="18px" />
      </button>
    </template>
  </q-input>
</template>

<script setup lang="ts">
import { ref } from 'vue';

const model = defineModel<string>({ required: true });
const visible = ref(false);
</script>
