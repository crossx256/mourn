<template>
  <div>
    <!-- Create / hint card -->
    <q-card flat bordered dark class="dash-card mb-5">
      <q-card-section>
        <div class="dash-section-title">save current look</div>
        <form class="dash-inline-form" @submit.prevent="createPreset">
          <q-input
            v-model="newPresetName"
            outlined
            square
            dense
            maxlength="60"
            placeholder="preset name"
            aria-label="preset name"
          />
          <button
            type="submit"
            class="m-btn m-btn--primary"
            :disabled="!newPresetName.trim() || presetCount >= MAX_PRESETS"
          >
            save
          </button>
        </form>
        <p class="m-hint mt-2">{{ presetCount }} / {{ MAX_PRESETS }} used</p>
      </q-card-section>
    </q-card>

    <!-- Presets list -->
    <q-card flat bordered dark class="dash-card">
      <q-card-section>
        <div class="dash-section-title">saved presets</div>

        <div v-if="store.isLoadingPresets" class="m-empty">loading…</div>
        <div v-else-if="!store.presets.length" class="m-empty">no presets yet</div>

        <div v-else class="m-list">
          <div v-for="preset in store.presets" :key="preset.id" class="m-row">
            <div class="m-row__main">
              <span class="m-row__title">{{ preset.name }}</span>
              <span class="m-row__sub">updated {{ formatDate(preset.updatedAt) }}</span>
            </div>
            <div class="m-row__actions">
              <button
                type="button"
                class="m-btn m-btn--sm"
                :disabled="applyingId === preset.id"
                @click="applyPreset(preset.id)"
              >
                apply
              </button>
              <button type="button" class="m-btn m-btn--sm" @click="startRename(preset)">
                rename
              </button>
              <button
                type="button"
                class="m-btn m-btn--sm m-btn--danger"
                :disabled="deletingId === preset.id"
                @click="deletePreset(preset)"
              >
                delete
              </button>
            </div>
          </div>
        </div>
      </q-card-section>
    </q-card>

    <!-- Rename dialog -->
    <q-dialog v-model="renameDialogOpen">
      <DialogCard title="rename preset" @close="renameDialogOpen = false">
        <q-input
          v-model="renameValue"
          outlined
          square
          dense
          autofocus
          maxlength="60"
          aria-label="preset name"
          @keyup.enter="confirmRename"
        />
        <template #actions>
          <button type="button" class="m-btn" @click="renameDialogOpen = false">cancel</button>
          <button
            type="button"
            class="m-btn m-btn--primary"
            :disabled="!renameValue.trim()"
            @click="confirmRename"
          >
            save
          </button>
        </template>
      </DialogCard>
    </q-dialog>
  </div>
</template>

<script setup lang="ts">
import DialogCard from 'src/components/DialogCard.vue';
import { computed, ref, onMounted } from 'vue';
import { useQuasar } from 'quasar';
import { useDashboardStore } from 'src/stores/dashboard';
import type { ProfilePreset } from 'src/stores/dashboard';

const $q = useQuasar();
const store = useDashboardStore();

onMounted(() => {
  if (!store.presets.length) void store.fetchPresets();
});

const MAX_PRESETS = 5;

const newPresetName = ref('');
const applyingId = ref('');
const deletingId = ref('');

const presetCount = computed(() => store.presets.length);

const renameDialogOpen = ref(false);
const renameValue = ref('');
const renameTarget = ref<ProfilePreset | null>(null);

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  } catch {
    return 'unknown';
  }
}

async function createPreset() {
  const name = newPresetName.value.trim();
  if (!name) return;
  if (presetCount.value >= MAX_PRESETS) {
    $q.notify({
      type: 'negative',
      message: `You can save up to ${MAX_PRESETS} presets.`,
    });
    return;
  }
  const res = await store.createPreset(name);
  $q.notify({
    type: res.success ? 'positive' : 'negative',
    message: res.success ? 'preset saved' : res.error || 'Failed to save preset',
  });
  if (res.success) newPresetName.value = '';
}

async function applyPreset(id: string) {
  applyingId.value = id;
  const res = await store.applyPreset(id);
  applyingId.value = '';
  $q.notify({
    type: res.success ? 'positive' : 'negative',
    message: res.success ? 'preset applied to your profile' : res.error || 'Failed to apply preset',
  });
}

function startRename(preset: ProfilePreset) {
  renameTarget.value = preset;
  renameValue.value = preset.name;
  renameDialogOpen.value = true;
}

async function confirmRename() {
  if (!renameTarget.value) return;
  const name = renameValue.value.trim();
  if (!name) return;
  const res = await store.updatePreset(renameTarget.value.id, { name });
  if (!res.success) {
    $q.notify({
      type: 'negative',
      message: res.error || 'failed to rename preset',
    });
  }
  renameDialogOpen.value = false;
  renameTarget.value = null;
}

async function deletePreset(preset: ProfilePreset) {
  deletingId.value = preset.id;
  const res = await store.deletePreset(preset.id);
  deletingId.value = '';
  $q.notify({
    type: res.success ? 'positive' : 'negative',
    message: res.success ? 'preset deleted' : res.error || 'Failed to delete preset',
  });
}
</script>
