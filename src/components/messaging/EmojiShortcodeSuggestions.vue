<template>
  <div
    v-if="suggestions.length"
    :id="listId"
    class="emoji-shortcode-list"
    role="listbox"
    aria-label="Emoji suggestions"
  >
    <div
      v-for="({ name, emoji }, index) in suggestions"
      :id="`${listId}-${index}`"
      :key="name"
      class="emoji-shortcode-option"
      role="option"
      :aria-selected="index === activeIndex"
      @mousedown.prevent
      @click="emit('choose', index)"
    >
      <span class="emoji-shortcode-glyph" aria-hidden="true">{{ emoji }}</span>
      <span>:{{ name }}:</span>
    </div>
  </div>
</template>

<script setup lang="ts">
defineProps<{
  listId: string;
  suggestions: readonly { name: string; emoji: string }[];
  activeIndex: number;
}>();

const emit = defineEmits<{ choose: [index: number] }>();
</script>

<style scoped>
.emoji-shortcode-list {
  position: absolute;
  inset-inline: 0;
  bottom: calc(100% + 6px);
  z-index: 21;
  width: min(100%, 24rem);
  margin-inline: auto;
  padding: 4px;
  border: 1px solid rgb(var(--m-borderStrong-rgb));
  border-radius: var(--m-radius-panel);
  background: rgb(var(--m-bg-rgb));
  color: rgb(var(--m-text-rgb));
}

.emoji-shortcode-option {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 36px;
  padding: 4px 8px;
  border-radius: var(--m-radius-sm);
  cursor: pointer;
}

.emoji-shortcode-option[aria-selected='true'],
.emoji-shortcode-option:hover {
  background: rgb(var(--m-text-rgb) / 0.12);
}

.emoji-shortcode-glyph {
  width: 1.5em;
  font-size: 1.25em;
  text-align: center;
}
</style>
