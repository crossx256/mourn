<template>
  <q-page>
    <div class="m-page m-page--narrow">
      <PageHeader title="about" />
      <AboutMournContent />
    </div>
  </q-page>
</template>

<script setup lang="ts">
import AboutMournContent from 'src/components/AboutMournContent.vue';
import PageHeader from 'src/components/PageHeader.vue';
</script>
