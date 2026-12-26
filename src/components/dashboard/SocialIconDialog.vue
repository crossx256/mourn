<template>
  <q-dialog :model-value="modelValue" @update:model-value="onModel" @show="onShow">
    <DialogCard :title="`${platformLabel} icon`" size="md" @close="onModel(false)">
      <div class="m-media">
        <span class="m-thumb" aria-hidden="true">
          <img v-if="draft?.kind === 'image'" :src="draft.value" alt="" />
          <span v-else-if="draft?.kind === 'emoji'">{{ draft.value }}</span>
          <q-icon v-else :name="previewGlyph" />
        </span>
        <span class="m-hint">{{ draftLabel }}</span>
      </div>

      <q-tabs v-model="tab" dense no-caps align="left">
        <q-tab name="icon" label="icon" />
        <q-tab name="emoji" label="emoji" />
        <q-tab name="upload" label="upload" />
      </q-tabs>

      <template v-if="tab === 'icon'">
        <q-input
          v-model="filter"
          outlined
          square
          dense
          clearable
          placeholder="search icons"
          aria-label="search icons"
        >
          <template #prepend><q-icon name="mdi-magnify" size="18px" /></template>
        </q-input>
        <div class="m-stack m-scroll">
          <div v-for="group in visibleGroups" :key="group.id" class="m-field">
            <span class="m-hint">{{ group.label }}</span>
            <div class="m-icon-grid">
              <button
                v-for="option in group.options"
                :key="`${group.id}-${option.value}`"
                :title="option.label"
                :aria-label="option.label"
                type="button"
                class="m-icon-cell"
                :class="{ 'is-active': draft?.kind === 'icon' && draft.value === option.value }"
                :aria-pressed="draft?.kind === 'icon' && draft.value === option.value"
                @click="pickIcon(option.value)"
              >
                <q-icon :name="option.value" />
              </button>
            </div>
          </div>
          <p v-if="!visibleGroups.length" class="m-empty">no match</p>
        </div>
      </template>

      <div v-else-if="tab === 'emoji'" class="m-icon-grid m-scroll">
        <button
          v-for="emoji in EMOJI_PRESETS"
          :key="emoji"
          :aria-label="`use ${emoji}`"
          type="button"
          class="m-icon-cell"
          :class="{ 'is-active': draft?.kind === 'emoji' && draft.value === emoji }"
          :aria-pressed="draft?.kind === 'emoji' && draft.value === emoji"
          @click="pickEmoji(emoji)"
        >
          {{ emoji }}
        </button>
      </div>

      <template v-else>
        <q-file
          v-model="uploadFile"
          outlined
          square
          dense
          accept="image/png,image/jpeg,image/webp,image/gif"
          label="png, jpeg, webp or gif"
          :disable="uploading"
          :loading="uploading"
          @update:model-value="onUpload"
        />
        <p v-if="uploadError" class="m-error" role="alert">{{ uploadError }}</p>
      </template>

      <template #actions>
        <button type="button" class="m-btn social-icon-reset" @click="save(null)">
          use platform icon
        </button>
        <button type="button" class="m-btn" @click="onModel(false)">cancel</button>
        <button type="button" class="m-btn m-btn--primary" :disabled="!draft" @click="save(draft)">
          save
        </button>
      </template>
    </DialogCard>
  </q-dialog>
</template>

<script setup lang="ts">
import DialogCard from 'src/components/DialogCard.vue';
import { computed, ref } from 'vue';
import { EMOJI_PRESETS, ICON_LIBRARY } from 'src/constants/linkIcons';
import { PLATFORM_ICONS, socialIconDisplay } from 'src/utils/socialLinks';
import type { ProfileLinkIcon } from 'src/types/profile';

const props = defineProps<{
  modelValue: boolean;
  /** Platform key the icon belongs to (also the socialLinks key). */
  platformKey: string;
  platformLabel: string;
  current: ProfileLinkIcon | null;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  save: [icon: ProfileLinkIcon | null];
}>();

const tab = ref<'icon' | 'emoji' | 'upload'>('icon');
const filter = ref('');
const draft = ref<ProfileLinkIcon | null>(null);
const uploadFile = ref<File | null>(null);
const uploading = ref(false);
const uploadError = ref('');

const previewGlyph = computed(() => {
  const display = socialIconDisplay(draft.value, PLATFORM_ICONS[props.platformKey] || 'mdi-link');
  return display.icon ?? 'mdi-link';
});

const draftLabel = computed(() => {
  if (!draft.value) return 'using the platform icon';
  if (draft.value.kind === 'image') return 'your uploaded image';
  if (draft.value.kind === 'emoji') return `emoji ${draft.value.value}`;
  if (draft.value.kind === 'platform') return `platform icon · ${draft.value.value}`;
  return draft.value.value;
});

const visibleGroups = computed(() => {
  const needle = filter.value.trim().toLowerCase();
  if (!needle) return ICON_LIBRARY;
  return ICON_LIBRARY.map((group) => ({
    ...group,
    options: group.options.filter(
      (option) =>
        option.label.toLowerCase().includes(needle) || option.value.toLowerCase().includes(needle),
    ),
  })).filter((group) => group.options.length);
});

function onModel(value: boolean) {
  emit('update:modelValue', value);
}

function onShow() {
  draft.value = props.current ?? null;
  filter.value = '';
  uploadError.value = '';
  uploadFile.value = null;
  // Open on the tab that matches what is stored, so "edit" lands where the user expects.
  if (props.current?.kind === 'emoji') tab.value = 'emoji';
  else if (props.current?.kind === 'image') tab.value = 'upload';
  else tab.value = 'icon';
}

function pickIcon(value: string) {
  draft.value = { kind: 'icon', value };
}

function pickEmoji(emoji: string) {
  draft.value = { kind: 'emoji', value: emoji };
}

async function onUpload(file: File | null) {
  if (!file) return;
  uploadError.value = '';
  uploading.value = true;
  try {
    const { useDashboardStore } = await import('src/stores/dashboard');
    const store = useDashboardStore();
    const url = await store.uploadFile(file, 'linkIcon');
    if (!url) {
      uploadError.value = store.error || 'upload failed';
      return;
    }
    draft.value = { kind: 'image', value: url };
  } finally {
    uploading.value = false;
  }
}

function save(icon: ProfileLinkIcon | null) {
  emit('save', icon);
  emit('update:modelValue', false);
}
</script>

<style scoped>
.social-icon-reset {
  margin-right: auto;
}
</style>
