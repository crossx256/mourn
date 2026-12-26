<template>
  <q-page>
    <div class="m-page m-page--narrow">
      <PageHeader title="contact" />
      <section class="m-card m-stack">
        <p class="m-prose m-0">
          discord is the fastest way to reach us, business inquiries included.
        </p>
        <div>
          <a
            class="m-btn m-btn--primary"
            href="https://discord.gg/sGp8A3nfKj"
            target="_blank"
            rel="noopener"
          >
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
  title: 'contact — mourn',
  meta: {
    description: {
      name: 'description',
      content:
        'Contact the mourn team. Business inquiries welcome. Support tickets answered within 24 hours.',
    },
  },
});
</script>
