<template>
  <q-page>
    <div class="m-page">
      <PageHeader title="download">
        <span class="download-version">{{ appVersion }}</span>
      </PageHeader>

      <div class="download-cards">
        <DownloadCard
          v-for="option in downloadOptions"
          :key="option.os"
          :label="option.label"
          :file="option.file"
          :highlight="option.os === detectedOS"
          :icon="option.icon"
        />
      </div>

      <section class="m-card download-verify">
        <h2 class="m-section-title">verify your download</h2>
        <p class="m-prose">
          Compare the hash with <code>sha256sum</code> on Linux or
          <code>certutil -hashfile</code> on Windows.
        </p>
        <q-table
          :rows="checksums"
          :columns="columns"
          row-key="filename"
          flat
          class="checksum-table"
          hide-bottom
          :loading="isLoadingChecksums"
        >
          <template #body-cell-hash="props">
            <q-td :props="props">
              <span class="checksum-hash">{{ props.row.hash }}</span>
            </q-td>
          </template>
        </q-table>

        <div v-if="androidSigner" class="android-signer">
          <h2 class="m-section-title">android signing certificate</h2>
          <p class="m-prose">
            An APK signed with any other key is not ours. Verify it with
            <code>{{ androidSigner.verifyCommand }}</code
            >.
          </p>
          <p class="checksum-hash">{{ androidSigner.certificateSha256 }}</p>
          <p class="m-prose">
            {{ androidSigner.certificateSubject }} · {{ androidSigner.keyAlgorithm }}
          </p>
        </div>
      </section>
    </div>
  </q-page>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { Platform } from 'quasar';
import PageHeader from 'src/components/PageHeader.vue';
import DownloadCard from 'components/DownloadCard.vue';
import { api, resolveApiUrl } from 'boot/axios';
import appPackage from '../../package.json';

const downloadOptions = [
  {
    os: 'windows-exe',
    label: 'Windows (.exe)',
    file: resolveApiUrl('/api/download/windows-exe'),
    icon: 'mdi-microsoft-windows',
  },
  {
    os: 'windows-msi',
    label: 'Windows (.msi)',
    file: resolveApiUrl('/api/download/windows-msi'),
    icon: 'mdi-microsoft-windows',
  },
  {
    os: 'linux-appimage',
    label: 'Linux (.AppImage)',
    file: resolveApiUrl('/api/download/appimage'),
    icon: 'mdi-linux',
  },
  {
    os: 'linux-deb',
    label: 'Linux (.deb)',
    file: resolveApiUrl('/api/download/deb'),
    icon: 'mdi-debian',
  },
  {
    os: 'android-apk',
    label: 'Android (.apk)',
    file: resolveApiUrl('/api/download/android-apk'),
    icon: 'mdi-android',
  },
];

const detectedOS = ref('');
const appVersion = `v${appPackage.version}`;
const isLoadingChecksums = ref(true);
const checksums = ref<Array<{ platform: string; filename: string; hash: string }>>([]);

type AndroidSigner = {
  certificateSha256: string;
  certificateSubject: string;
  keyAlgorithm: string;
  verifyCommand: string;
};
const androidSigner = ref<AndroidSigner | null>(null);

onMounted(() => {
  if (Platform.is.win) detectedOS.value = 'windows-exe';
  else if (Platform.is.linux) detectedOS.value = 'linux-appimage';

  void loadChecksums();
});

const columns = [
  {
    name: 'platform',
    label: 'Platform',
    field: 'platform',
    align: 'left' as const,
    style: 'width: 120px',
  },
  {
    name: 'filename',
    label: 'Filename',
    field: 'filename',
    align: 'left' as const,
    style: 'width: 200px',
  },
  { name: 'hash', label: 'SHA-256 Hash', field: 'hash', align: 'left' as const },
];

async function loadChecksums() {
  try {
    const response = await api.get('/api/download/checksums');
    const payload = response.data;
    const assets = Array.isArray(payload?.assets) ? payload.assets : [];

    const signer = payload?.androidSigner;
    androidSigner.value =
      signer && typeof signer.certificateSha256 === 'string' ? (signer as AndroidSigner) : null;

    const platformLabels: Record<string, string> = {
      'windows-exe': 'Windows (.exe)',
      'windows-msi': 'Windows (.msi)',
      appimage: 'Linux (.AppImage)',
      deb: 'Linux (.deb)',
      'android-apk': 'Android (.apk)',
    };

    checksums.value = assets.map(
      (asset: {
        platform?: string;
        filename?: string;
        digest?: string | null;
        sha256?: string | null;
      }) => {
        const rawPlatform = String(asset.platform || '');
        const platform = platformLabels[rawPlatform] || rawPlatform.toUpperCase();
        return {
          platform,
          filename: String(asset.filename || ''),
          hash: String(asset.digest || asset.sha256 || 'Unavailable'),
        };
      },
    );
  } catch (error) {
    const status =
      error && typeof error === 'object' && 'response' in error
        ? (error as { response?: { status?: number } }).response?.status
        : null;
    console.error('Failed to load release checksums:', status || '', error);
    checksums.value = [
      {
        platform: 'N/A',
        filename: 'Release checksums unavailable',
        hash: status
          ? `Backend returned HTTP ${status}`
          : 'Check the backend /api/download/checksums endpoint',
      },
    ];
  } finally {
    isLoadingChecksums.value = false;
  }
}
</script>

<style scoped>
.download-version {
  color: var(--dash-muted);
  font-size: var(--fs-sm);
}

.download-cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: var(--sp-3);
  margin-bottom: var(--sp-4);
}

.download-verify p {
  margin: 0 0 var(--sp-4);
}

.download-verify code {
  color: var(--dash-text);
}

.checksum-table {
  background: transparent;
}

.checksum-table :deep(:is(th, td)) {
  padding: var(--sp-3) var(--sp-3) var(--sp-3) 0;
  border-color: var(--dash-border);
  font-size: var(--fs-sm);
}

.checksum-table :deep(th) {
  color: var(--dash-muted);
  font-weight: 500;
  text-transform: lowercase;
}

.checksum-hash {
  color: var(--dash-text);
  font-size: var(--fs-sm);
  overflow-wrap: anywhere;
  user-select: all;
  white-space: normal;
}

.android-signer {
  margin-top: var(--sp-5);
}
</style>
