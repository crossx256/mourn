<template>
  <a
    :href="file"
    target="_blank"
    rel="noopener noreferrer"
    class="download-card"
    :class="{ 'download-card--detected': highlight }"
  >
    <q-icon :name="icon" size="28px" />
    <span class="download-card__label">{{ label }}</span>
    <span class="download-card__action">{{ highlight ? 'your system' : 'download' }}</span>
  </a>
</template>

<script setup lang="ts">
defineProps<{ label: string; file: string; highlight: boolean; icon: string }>();
</script>

<style scoped>
.download-card {
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
  padding: var(--sp-5);
  border: 1px solid var(--dash-border);
  background: var(--dash-panel);
  color: var(--dash-text);
  text-decoration: none;
  transition: border-color 0.15s ease;
}

.download-card:hover,
.download-card--detected {
  border-color: var(--primary);
}

.download-card .q-icon {
  margin-bottom: var(--sp-2);
  color: var(--primary);
}

.download-card__label {
  font-size: var(--fs-lg);
  font-weight: 600;
}

.download-card__action {
  color: var(--dash-muted);
  font-size: var(--fs-sm);
}
</style>
