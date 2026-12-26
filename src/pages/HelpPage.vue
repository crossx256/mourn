<template>
  <q-page>
    <div class="m-page m-page--narrow">
      <PageHeader title="help" />
      <section class="m-card m-stack">
        <p class="m-prose m-0">
          open a ticket for support or to report something. for a quick answer, use discord.
        </p>
        <div class="flex flex-wrap gap-2">
          <router-link class="m-btn m-btn--primary" to="/tickets">
            <q-icon name="mdi-ticket-confirmation-outline" size="16px" />
            open a ticket
          </router-link>
          <a class="m-btn" href="https://discord.gg/sGp8A3nfKj" target="_blank" rel="noopener">
            <q-icon name="fa-brands fa-discord" size="16px" />
            join discord
          </a>
        </div>
      </section>
    </div>
  </q-page>
</template>

<script setup lang="ts">
import { useMeta } from 'quasar';
import PageHeader from 'src/components/PageHeader.vue';

useMeta({
  title: 'help — mourn',
  meta: {
    description: {
      name: 'description',
      content: 'Get help and support for mourn. Contact us via Discord for immediate assistance.',
    },
  },
});
</script>
