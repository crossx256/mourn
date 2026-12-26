<template>
  <q-list class="user-results">
    <q-item v-for="user in nav.searchResults.value" :key="user.id" class="search-result-item">
      <q-item-section avatar>
        <q-avatar size="28px" class="bg-dash-border">
          <img
            v-if="user.profile?.profilePicture"
            :src="user.profile.profilePicture"
            :alt="user.username"
          />
          <q-icon v-else name="sym_o_account_circle" size="20px" />
        </q-avatar>
      </q-item-section>
      <q-item-section>
        <q-item-label class="ellipsis">{{ user.username }}</q-item-label>
        <q-item-label v-if="user.profile?.displayName" caption class="ellipsis">
          {{ user.profile.displayName }}
        </q-item-label>
      </q-item-section>
      <q-item-section side>
        <div class="flex no-wrap items-center gap-1">
          <q-btn
            flat
            dense
            icon="sym_o_open_in_new"
            size="sm"
            aria-label="view profile"
            @click.stop="nav.navigateToUser(user.username)"
          >
            <q-tooltip>view profile</q-tooltip>
          </q-btn>
          <q-btn
            flat
            dense
            icon="mdi-link-plus"
            size="sm"
            aria-label="send link request"
            :loading="nav.isLinkRequesting(user.id)"
            :disable="nav.isLinkRequesting(user.id)"
            @click.stop="nav.requestLink(user.id)"
          >
            <q-tooltip>send link request</q-tooltip>
          </q-btn>
        </div>
      </q-item-section>
    </q-item>
  </q-list>
</template>

<script setup lang="ts">
import type { useNavigation } from 'src/composables/useNavigation';

defineProps<{ nav: ReturnType<typeof useNavigation> }>();
</script>

<style scoped>
.user-results {
  background: var(--dash-panel);
  color: var(--dash-text);
  font-size: var(--fs-md);
}

.user-results .q-item__label--caption {
  color: var(--dash-muted);
  font-size: var(--fs-sm);
}
</style>
