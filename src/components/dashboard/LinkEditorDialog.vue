<template>
  <q-dialog :model-value="modelValue" @update:model-value="(open: boolean) => !open && close()">
    <DialogCard :title="isHeader ? 'edit section heading' : 'edit link'" size="md" @close="close">
      <template v-if="draft">
        <div class="m-field">
          <label class="m-label" for="link-title">title</label>
          <q-input
            v-model="draft.title"
            for="link-title"
            dense
            outlined
            square
            :maxlength="LINK_TITLE_MAX"
            counter
            @update:model-value="touch"
          />
        </div>
        <template v-if="!isHeader">
          <div class="m-field">
            <label class="m-label" for="link-sub">subtitle (optional)</label>
            <q-input
              v-model="draft.subtitle"
              for="link-sub"
              dense
              outlined
              square
              :maxlength="LINK_SUBTITLE_MAX"
              counter
              @update:model-value="touch"
            />
          </div>
          <div class="m-field">
            <label class="m-label" for="link-url">url</label>
            <q-input
              v-model="draft.url"
              for="link-url"
              dense
              outlined
              square
              placeholder="https://"
              :error="!!urlError"
              :error-message="urlError"
              @update:model-value="touch"
            />
          </div>
          <div class="m-field">
            <span class="m-label">icon</span>
            <q-tabs v-model="iconTab" dense no-caps align="left">
              <q-tab name="platform" label="platform" />
              <q-tab name="icon" label="icon" />
              <q-tab name="emoji" label="emoji" />
              <q-tab name="upload" label="upload" />
            </q-tabs>
            <div v-if="iconTab === 'platform'" class="m-stack">
              <q-input
                v-model="platformFilter"
                placeholder="search platforms"
                aria-label="search platforms"
                dense
                outlined
                square
                clearable
              >
                <template #prepend><q-icon name="mdi-magnify" size="18px" /></template>
              </q-input>
              <p v-if="!filteredPlatformOptions.length" class="m-empty">no match</p>
              <div class="m-icon-grid m-scroll">
                <button
                  v-for="option in filteredPlatformOptions"
                  :key="option.value"
                  :title="option.label"
                  :aria-label="option.label"
                  type="button"
                  class="m-icon-cell"
                  :class="{
                    'is-active':
                      draft.icon.kind === 'platform' && draft.icon.value === option.platform,
                  }"
                  :aria-pressed="
                    draft.icon.kind === 'platform' && draft.icon.value === option.platform
                  "
                  @click="pickPlatform(option.platform!)"
                >
                  <q-icon :name="option.value" />
                </button>
              </div>
            </div>
            <div v-else-if="iconTab === 'icon'" class="m-stack m-scroll">
              <div v-for="group in ICON_LIBRARY" :key="group.id" class="m-field">
                <span class="m-hint">{{ group.label }}</span>
                <div class="m-icon-grid">
                  <button
                    v-for="option in group.options"
                    :key="`${group.id}-${option.value}`"
                    :title="option.label"
                    :aria-label="option.label"
                    type="button"
                    class="m-icon-cell"
                    :class="{
                      'is-active': draft.icon.kind === 'icon' && draft.icon.value === option.value,
                    }"
                    :aria-pressed="draft.icon.kind === 'icon' && draft.icon.value === option.value"
                    @click="pickIcon(option.value)"
                  >
                    <q-icon :name="option.value" />
                  </button>
                </div>
              </div>
            </div>
            <div v-else-if="iconTab === 'emoji'" class="m-icon-grid m-scroll">
              <button
                v-for="emoji in EMOJI_PRESETS"
                :key="emoji"
                :aria-label="`use ${emoji}`"
                type="button"
                class="m-icon-cell"
                :class="{ 'is-active': draft.icon.kind === 'emoji' && draft.icon.value === emoji }"
                :aria-pressed="draft.icon.kind === 'emoji' && draft.icon.value === emoji"
                @click="pickEmoji(emoji)"
              >
                {{ emoji }}
              </button>
            </div>
            <div v-else class="m-media">
              <div class="m-thumb">
                <img v-if="draft.icon.kind === 'image'" :src="draft.icon.value" alt="" />
                <q-icon v-else name="mdi-image-outline" />
              </div>
              <q-file
                v-model="uploadFile"
                label="png, jpeg, webp or gif"
                accept="image/png,image/jpeg,image/webp,image/gif"
                dense
                outlined
                square
                :loading="uploading"
                @update:model-value="onUpload"
              />
            </div>
            <p v-if="uploadError" class="m-error" role="alert">{{ uploadError }}</p>
          </div>

          <div class="m-field">
            <span class="m-label">thumbnail (card and grid layouts)</span>
            <div class="m-media">
              <div class="m-thumb">
                <img v-if="draft.thumb" :src="draft.thumb" alt="" />
                <q-icon v-else name="mdi-image-outline" />
              </div>
              <q-file
                v-model="thumbFile"
                label="png, jpeg, webp or gif"
                accept="image/png,image/jpeg,image/webp,image/gif"
                dense
                outlined
                square
                :loading="thumbUploading"
                @update:model-value="onThumbUpload"
              >
                <template v-if="draft.thumb" #append>
                  <q-btn
                    flat
                    dense
                    icon="mdi-close"
                    size="sm"
                    aria-label="remove thumbnail"
                    @click.stop.prevent="clearThumb"
                  />
                </template>
              </q-file>
            </div>
            <p v-if="thumbError" class="m-error" role="alert">{{ thumbError }}</p>
          </div>

          <div class="link-editor-pair">
            <div class="m-field">
              <label class="m-label" for="link-style">style</label>
              <q-select
                v-model="draft.style"
                for="link-style"
                :options="styleOptions"
                outlined
                square
                dense
                emit-value
                map-options
                @update:model-value="touch"
              />
            </div>
            <div class="m-field">
              <label class="m-label" for="link-accent">accent</label>
              <q-input
                v-model="draft.accent"
                for="link-accent"
                outlined
                square
                dense
                @update:model-value="touch"
              >
                <template #prepend>
                  <span
                    class="link-editor-swatch"
                    :style="{ background: draft.accent || 'transparent' }"
                  />
                </template>
                <template #append>
                  <q-icon name="mdi-eyedropper" size="16px" class="cursor-pointer">
                    <q-popup-proxy>
                      <q-color v-model="draft.accent" dark @update:model-value="touch" />
                    </q-popup-proxy>
                  </q-icon>
                </template>
              </q-input>
            </div>
          </div>

          <div>
            <div class="m-setting">
              <div class="m-setting__text">featured</div>
              <q-toggle
                v-model="draft.featured"
                dense
                aria-label="featured"
                @update:model-value="touch"
              />
            </div>
            <div class="m-setting">
              <div class="m-setting__text">visible</div>
              <q-toggle
                v-model="draft.visible"
                dense
                aria-label="visible"
                @update:model-value="touch"
              />
            </div>
          </div>
        </template>
        <p v-if="applyError" class="m-error" role="alert">{{ applyError }}</p>
      </template>

      <template #actions>
        <button type="button" class="m-btn m-btn--danger link-editor-delete" @click="remove">
          delete
        </button>
        <button type="button" class="m-btn" @click="close">cancel</button>
        <button type="button" class="m-btn m-btn--primary" :disabled="!dirty" @click="apply">
          apply
        </button>
      </template>
    </DialogCard>
  </q-dialog>
</template>

<script setup lang="ts">
import DialogCard from 'src/components/DialogCard.vue';
import { computed, ref, watch } from 'vue';
import { useDashboardStore } from 'src/stores/dashboard';
import { EMOJI_PRESETS, ICON_LIBRARY } from 'src/constants/linkIcons';
import { LINK_SUBTITLE_MAX, LINK_TITLE_MAX } from 'src/utils/profileLinks';
import { PLATFORM_ICONS, parseSocialUrl, recognizeSocialDomain } from 'src/utils/socialLinks';
import type { ProfileLink } from 'src/types/profile';

const props = defineProps<{
  modelValue: boolean;
  link: ProfileLink | null;
  /**
   * Optional rule check run before the edit is emitted. Returning a message keeps the
   * dialog open and shows it, so a rule can never be broken by an edit that only the
   * editor can see (e.g. the one-unrecognised-link limit across the whole list).
   */
  validate?: (link: ProfileLink) => string | null;
}>();
const emit = defineEmits<{
  'update:modelValue': [boolean];
  apply: [ProfileLink];
  remove: [string];
}>();

const dashboardStore = useDashboardStore();

const draft = ref<ProfileLink | null>(null);
const original = ref('');
const dirty = ref(false);
const iconTab = ref<'platform' | 'icon' | 'emoji' | 'upload'>('platform');
const uploadFile = ref<File | null>(null);
const uploading = ref(false);
const uploadError = ref('');
const applyError = ref('');
const thumbFile = ref<File | null>(null);
const thumbUploading = ref(false);
const thumbError = ref('');

const isHeader = computed(() => draft.value?.kind === 'header');

const styleOptions = [
  { label: 'follow layout', value: 'inherit' },
  { label: 'button', value: 'button' },
  { label: 'icon only', value: 'icon' },
  { label: 'text', value: 'text' },
  { label: 'card', value: 'card' },
];

/** Platform glyphs, ordered by the recognition table, as { platform, glyph, label }. */
const platformOptions = computed(() =>
  Object.entries(PLATFORM_ICONS).map(([platform, glyph]) => ({
    platform,
    value: glyph,
    label: platform,
  })),
);

/** 200+ platforms: without a filter the grid is a wall of icons. */
const platformFilter = ref('');
const filteredPlatformOptions = computed(() => {
  const needle = platformFilter.value.trim().toLowerCase().replace(/^@/, '');
  if (!needle) return platformOptions.value;
  return platformOptions.value.filter(
    (option) =>
      option.label.includes(needle) ||
      option.platform.includes(needle) ||
      needle.startsWith(option.platform),
  );
});

const urlError = computed(() => {
  if (!draft.value || isHeader.value) return '';
  const url = draft.value.url ?? '';
  if (!url.trim()) return 'a url is required';
  return parseSocialUrl(url) ? '' : 'needs a full http(s) address, without credentials';
});

/** Which tab the current icon kind maps to, so opening a row lands somewhere sensible. */
function tabForIcon(link: ProfileLink): typeof iconTab.value {
  if (link.icon.kind === 'emoji') return 'emoji';
  if (link.icon.kind === 'image') return 'upload';
  if (link.icon.kind === 'icon') return 'icon';
  return 'platform';
}

watch(
  () => [props.modelValue, props.link] as const,
  ([open, link]) => {
    if (!open || !link) return;
    draft.value = JSON.parse(JSON.stringify(link)) as ProfileLink;
    original.value = JSON.stringify(link);
    dirty.value = false;
    applyError.value = '';
    uploadFile.value = null;
    uploadError.value = '';
    iconTab.value = tabForIcon(link);
  },
  { immediate: true },
);

function touch() {
  applyError.value = '';
  dirty.value = JSON.stringify(draft.value) !== original.value;
}

function close() {
  emit('update:modelValue', false);
}

function pickPlatform(platform: string) {
  if (!draft.value) return;
  draft.value.icon = { kind: 'platform', value: platform };
  if (!draft.value.title.trim()) draft.value.title = platform;
  touch();
}

function pickIcon(value: string) {
  if (!draft.value) return;
  draft.value.icon = { kind: 'icon', value };
  touch();
}

function pickEmoji(emoji: string) {
  if (!draft.value) return;
  draft.value.icon = { kind: 'emoji', value: emoji };
  touch();
}

async function onUpload(file: File | null) {
  if (!file || !draft.value) return;
  uploadError.value = '';
  uploading.value = true;
  try {
    const url = await dashboardStore.uploadFile(file, 'linkIcon');
    if (!url) {
      uploadError.value = dashboardStore.error || 'upload failed';
      return;
    }
    draft.value.icon = { kind: 'image', value: url };
    touch();
  } finally {
    uploading.value = false;
    uploadFile.value = null;
  }
}

async function onThumbUpload(file: File | null) {
  if (!file || !draft.value) return;
  thumbError.value = '';
  thumbUploading.value = true;
  try {
    const url = await dashboardStore.uploadFile(file, 'linkThumb');
    if (!url) {
      thumbError.value = dashboardStore.error || 'upload failed';
      return;
    }
    draft.value.thumb = url;
    touch();
  } finally {
    thumbUploading.value = false;
    thumbFile.value = null;
  }
}

function clearThumb() {
  if (!draft.value) return;
  draft.value.thumb = null;
  touch();
}

/** Apply a pasted URL's platform/icon when the user opens the popup with nothing set. */
function syncIconFromUrl() {
  if (!draft.value || isHeader.value) return;
  const parsed = parseSocialUrl(draft.value.url ?? '');
  if (!parsed) return;
  const platform = recognizeSocialDomain(parsed);
  if (!platform) return;
  // Only auto-fill when the user has not picked anything deliberate yet.
  if (draft.value.icon.kind === 'icon' && draft.value.icon.value === 'mdi-link')
    draft.value.icon = { kind: 'platform', value: platform };
}

function apply() {
  if (!draft.value) return;
  if (!isHeader.value) {
    // The server drops links it cannot parse; refuse locally so nothing silently vanishes.
    const parsed = parseSocialUrl(draft.value.url ?? '');
    if (!parsed) {
      uploadError.value = '';
      return;
    }
    draft.value.url = parsed.href;
    if (!draft.value.title.trim()) draft.value.title = parsed.hostname.replace(/^www\./, '');
    syncIconFromUrl();
  } else if (!draft.value.title.trim()) {
    return;
  }
  const ruleError = props.validate?.(draft.value);
  if (ruleError) {
    applyError.value = ruleError;
    return;
  }
  emit('apply', draft.value);
  emit('update:modelValue', false);
}

function remove() {
  if (!draft.value) return;
  emit('remove', draft.value.id);
  emit('update:modelValue', false);
}
</script>

<style scoped>
.link-editor-pair {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--sp-4);
}
.link-editor-swatch {
  width: 16px;
  height: 16px;
  border: 1px solid var(--dash-border-hover);
}
.link-editor-delete {
  margin-right: auto;
}
</style>
