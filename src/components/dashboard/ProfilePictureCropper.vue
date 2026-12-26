<template>
  <q-dialog v-model="dialogOpen" persistent>
    <DialogCard title="crop picture" size="md" @close="cancel">
      <div class="cropper-wrap">
        <Cropper
          v-if="imageSrc"
          ref="cropperRef"
          :src="imageSrc"
          :stencil-component="CircleStencil"
          :stencil-props="{ aspectRatio: 1 }"
          :canvas="{ maxWidth: 512, maxHeight: 512 }"
          class="cropper-area"
          image-restriction="stencil"
          @change="schedulePreview"
        />
      </div>
      <div class="cropper-preview">
        <span class="m-hint">preview</span>
        <img v-if="previewUrl" :src="previewUrl" width="48" height="48" alt="" />
        <img v-if="previewUrl" :src="previewUrl" width="64" height="64" alt="" />
      </div>
      <template #actions>
        <button type="button" class="m-btn" @click="cancel">cancel</button>
        <button
          type="button"
          class="m-btn m-btn--primary"
          :disabled="uploading"
          @click="cropAndUpload"
        >
          {{ uploading ? 'uploading…' : 'crop and upload' }}
        </button>
      </template>
    </DialogCard>
  </q-dialog>
</template>

<script setup lang="ts">
import DialogCard from 'src/components/DialogCard.vue';
import { ref, watch, shallowRef } from 'vue';
import { Cropper, CircleStencil } from 'vue-advanced-cropper';
import 'vue-advanced-cropper/dist/style.css';

/* ----------------------------------------------------------------
   Props & Emits
   ---------------------------------------------------------------- */
const props = defineProps<{
  modelValue: boolean;
  file: File | null;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  cropped: [file: File];
}>();

/* ----------------------------------------------------------------
   State
   ---------------------------------------------------------------- */
const dialogOpen = ref(props.modelValue);
const cropperRef = shallowRef<InstanceType<typeof Cropper> | null>(null);
const imageSrc = ref('');
const previewUrl = ref('');
const uploading = ref(false);

let previewTimer: ReturnType<typeof setTimeout> | null = null;

/* ----------------------------------------------------------------
   Sync v-model
   ---------------------------------------------------------------- */
watch(
  () => props.modelValue,
  (val) => {
    dialogOpen.value = val;
  },
);
watch(dialogOpen, (val) => {
  emit('update:modelValue', val);
});

/* ----------------------------------------------------------------
   Load file into cropper when it changes
   ---------------------------------------------------------------- */
watch(
  () => props.file,
  (file) => {
    if (file) {
      const reader = new FileReader();
      reader.onload = (e) => {
        imageSrc.value = (e.target?.result as string) || '';
      };
      reader.readAsDataURL(file);
    } else {
      imageSrc.value = '';
      previewUrl.value = '';
    }
  },
  { immediate: true },
);

/* ----------------------------------------------------------------
   Live preview with debounce — updates on cropper interaction
   ---------------------------------------------------------------- */
watch(imageSrc, () => {
  // Refresh preview shortly after the image loads into the cropper
  schedulePreview();
});

function schedulePreview() {
  if (previewTimer) clearTimeout(previewTimer);
  previewTimer = setTimeout(() => {
    updatePreview();
  }, 300);
}

function updatePreview() {
  if (!cropperRef.value) return;
  const { canvas } = cropperRef.value.getResult();
  if (canvas) {
    previewUrl.value = canvas.toDataURL('image/webp', 0.8);
  }
}

/* ----------------------------------------------------------------
   Crop, compress, and emit the resulting File
   ---------------------------------------------------------------- */
async function cropAndUpload() {
  if (!cropperRef.value) return;
  uploading.value = true;

  try {
    const { canvas } = cropperRef.value.getResult();
    if (!canvas) return;

    // Draw into a fixed-size canvas (max 512×512) for compression
    const size = Math.min(canvas.width, 512);
    const out = document.createElement('canvas');
    out.width = size;
    out.height = size;
    const ctx = out.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(canvas, 0, 0, size, size);

    // Export as compressed webp blob
    const blob = await new Promise<Blob | null>((resolve) =>
      out.toBlob(resolve, 'image/webp', 0.82),
    );

    if (!blob) return;

    const file = new File([blob], 'avatar.webp', { type: 'image/webp' });
    emit('cropped', file);
    dialogOpen.value = false;
  } finally {
    uploading.value = false;
  }
}

/* ----------------------------------------------------------------
   Cancel
   ---------------------------------------------------------------- */
function cancel() {
  dialogOpen.value = false;
}
</script>

<style scoped>
.cropper-wrap {
  height: 320px;
  overflow: hidden;
  background: rgb(var(--m-bg-rgb));
}
.cropper-area {
  width: 100%;
  height: 100%;
}
.cropper-preview {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  min-height: 64px;
}
.cropper-preview img {
  border: 1px solid var(--dash-border);
  border-radius: 50%;
}

/* Override cropper internals for dark theme */
:deep(.vue-advanced-cropper__background) {
  background: #000 !important;
}
:deep(.vue-advanced-cropper__foreground) {
  background: rgba(0, 0, 0, 0.6) !important;
}
:deep(.vue-circle-stencil__preview) {
  border: 2px solid rgba(255, 0, 0, 0.6) !important;
}
:deep(.vue-simple-handler) {
  background: #ff0000 !important;
  width: 10px !important;
  height: 10px !important;
}
:deep(.vue-simple-line) {
  border-color: rgba(255, 0, 0, 0.4) !important;
}
</style>
