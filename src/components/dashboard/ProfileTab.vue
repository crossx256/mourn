<template>
  <div>
    <!-- Basic Info Section -->
    <q-card flat bordered dark class="dash-card mb-5">
      <q-card-section>
        <div class="dash-section-title">basic info</div>

        <div class="m-field" data-field="display-name">
          <span class="m-label">display name</span>
          <q-input
            v-model="displayName"
            :placeholder="dashboardStore.username"
            maxlength="50"
            dark
            outlined
            dense
            square
            class="dashboard-no-label-field"
          />
        </div>

        <div class="m-field mt-5" data-field="bio">
          <div class="m-label m-label--value">
            bio <span>{{ bioLength }}/500</span>
          </div>
          <q-input
            v-model="bio"
            type="textarea"
            maxlength="500"
            rows="3"
            dark
            outlined
            dense
            square
            autogrow
          />
        </div>
      </q-card-section>
    </q-card>

    <!-- Profile Picture Section -->
    <q-card flat bordered dark class="dash-card mb-5" data-field="profile-picture">
      <q-card-section>
        <div class="dash-section-title">profile picture</div>

        <div class="flex gap-4 items-start">
          <q-avatar size="64px" :square="profilePictureShape === 'square'" class="profile-avatar">
            <img v-if="profilePicture" :src="profilePicture" />
            <q-icon v-else name="mdi-account" size="24px" color="grey-7" />
          </q-avatar>

          <div class="flex-1">
            <div class="flex gap-2 items-center">
              <q-input
                v-model="profilePictureLink"
                placeholder="https://"
                dark
                outlined
                dense
                square
                class="flex-1 dashboard-no-label-field"
              />
              <q-btn
                flat
                dense
                icon="mdi-upload"
                class="upload-btn"
                aria-label="Upload profile picture"
                @click="triggerFileUpload"
              />
              <input
                ref="fileInput"
                type="file"
                accept="image/*"
                class="dashboard-native-file"
                aria-label="Choose profile picture"
                @change="handleFileSelect"
              />
            </div>

            <div v-if="pictureStatus" class="mt-2 text-xs text-muted">{{ pictureStatus }}</div>
            <div
              v-else-if="dashboardStore.isPictureStaged('profilePicture')"
              class="mt-2 text-xs text-muted"
            >
              preview only. it uploads when you save changes
            </div>

            <div class="mt-3 flex items-center gap-3" data-field="profile-picture-shape">
              <span class="m-label">shape</span>
              <q-btn-toggle
                v-model="profilePictureShape"
                no-caps
                dense
                unelevated
                class="shape-toggle"
                :options="[
                  { value: 'circle', icon: 'mdi-circle-outline' },
                  { value: 'square', icon: 'mdi-square-outline' },
                ]"
              />
            </div>
          </div>
        </div>
      </q-card-section>
    </q-card>

    <!-- Profile Picture Cropper Dialog (lazy-loaded) -->
    <ProfilePictureCropper
      v-if="showCropper"
      v-model="showCropper"
      :file="cropperFile"
      @cropped="stagePicture"
    />

    <!-- Visibility Options Section -->
    <q-card flat bordered dark class="dash-card mb-5">
      <q-card-section>
        <div class="dash-section-title">visible on your profile</div>

        <div class="toggle-grid">
          <label class="toggle-item">
            <input type="checkbox" v-model="showHandle" />
            <div class="toggle-switch"></div>
            <div class="toggle-info">
              <span class="toggle-label">@username</span>
            </div>
          </label>

          <label class="toggle-item">
            <input type="checkbox" v-model="showProfilePicture" />
            <div class="toggle-switch"></div>
            <div class="toggle-info">
              <span class="toggle-label">profile picture</span>
            </div>
          </label>

          <label class="toggle-item">
            <input type="checkbox" v-model="showViews" />
            <div class="toggle-switch"></div>
            <div class="toggle-info">
              <span class="toggle-label">views</span>
            </div>
          </label>

          <label class="toggle-item">
            <input type="checkbox" v-model="showReputation" />
            <div class="toggle-switch"></div>
            <div class="toggle-info">
              <span class="toggle-label">reputation</span>
            </div>
          </label>

          <label class="toggle-item">
            <input type="checkbox" v-model="showReferrals" />
            <div class="toggle-switch"></div>
            <div class="toggle-info">
              <span class="toggle-label">referrals</span>
            </div>
          </label>

          <label class="toggle-item">
            <input type="checkbox" v-model="showMemberSince" />
            <div class="toggle-switch"></div>
            <div class="toggle-info">
              <span class="toggle-label">join date</span>
            </div>
          </label>

          <label class="toggle-item">
            <input type="checkbox" v-model="showBadges" />
            <div class="toggle-switch"></div>
            <div class="toggle-info">
              <span class="toggle-label">badges</span>
            </div>
          </label>
        </div>
      </q-card-section>
    </q-card>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, defineAsyncComponent } from 'vue';
import { useDashboardStore } from 'src/stores/dashboard';

// Lazy-load the cropper to keep initial bundle size low
const ProfilePictureCropper = defineAsyncComponent(
  () => import('src/components/dashboard/ProfilePictureCropper.vue'),
);

const dashboardStore = useDashboardStore();

const pictureStatus = ref('');

// Computed properties with two-way binding to store
const displayName = computed({
  get: () => dashboardStore.profile.displayName || '',
  set: (value) => dashboardStore.updateField('displayName', value || null),
});

const bio = computed({
  get: () => dashboardStore.profile.bio || '',
  set: (value) => dashboardStore.updateField('bio', value || null),
});

const bioLength = computed(() => (dashboardStore.profile.bio || '').length);

const profilePicture = computed({
  get: () => dashboardStore.profile.profilePicture || '',
  set: (value) => dashboardStore.updateField('profilePicture', value || null),
});

// The link box stays empty while a chosen file is only a local preview.
const profilePictureLink = computed({
  get: () => (dashboardStore.isPictureStaged('profilePicture') ? '' : profilePicture.value),
  set: (value) => (profilePicture.value = value),
});

const profilePictureShape = computed({
  get: () => dashboardStore.profile.profilePictureShape || 'circle',
  set: (value) => dashboardStore.updateField('profilePictureShape', value),
});

const showHandle = computed({
  get: () => dashboardStore.profile.showHandle ?? true,
  set: (value) => dashboardStore.updateField('showHandle', value),
});

const showProfilePicture = computed({
  get: () => dashboardStore.profile.showProfilePicture ?? true,
  set: (value) => dashboardStore.updateField('showProfilePicture', value),
});

const showViews = computed({
  get: () => dashboardStore.profile.showViews,
  set: (value) => dashboardStore.updateField('showViews', value),
});

const showReputation = computed({
  get: () => dashboardStore.profile.showReputation,
  set: (value) => dashboardStore.updateField('showReputation', value),
});

const showReferrals = computed({
  get: () => dashboardStore.profile.showReferrals,
  set: (value) => dashboardStore.updateField('showReferrals', value),
});

const showMemberSince = computed({
  get: () => dashboardStore.profile.showMemberSince,
  set: (value) => dashboardStore.updateField('showMemberSince', value),
});

const showBadges = computed({
  get: () => dashboardStore.profile.showBadges,
  set: (value) => dashboardStore.updateField('showBadges', value),
});

// File input ref
const fileInput = ref<HTMLInputElement | null>(null);

// Cropper state
const showCropper = ref(false);
const cropperFile = ref<File | null>(null);

function triggerFileUpload() {
  fileInput.value?.click();
}

function handleFileSelect(event: Event) {
  const target = event.target as HTMLInputElement;
  const file = target.files?.[0];
  if (!file) return;

  // Reset the input so re-selecting the same file still fires `change`.
  target.value = '';

  // Animated GIFs must keep their animation — bypass the cropper (which
  // re-encodes to a single-frame static webp).
  if (file.type === 'image/gif' || /\.gif$/i.test(file.name)) {
    stagePicture(file);
    return;
  }

  // Open the cropper dialog for static images.
  cropperFile.value = file;
  showCropper.value = true;
}

function stagePicture(file: File) {
  pictureStatus.value = dashboardStore.stagePicture(file, 'profilePicture')
    ? ''
    : dashboardStore.error || 'This file cannot be used';
}
</script>

<!-- Styles moved to src/css/dashboard.scss -->
