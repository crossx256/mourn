<template>
  <q-page>
    <div class="m-page m-page--narrow">
      <PageHeader title="patch notes" />
      <!-- Markdown rendered from src/content/patchnotes.md -->
      <div class="patch-notes-body" v-html="renderedHtml" />
    </div>
  </q-page>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { Marked } from 'marked';
import DOMPurify from 'dompurify';
import PageHeader from 'src/components/PageHeader.vue';
import patchnotes from 'src/content/patchnotes.md?raw';

const markedInstance = new Marked({ gfm: true, breaks: true });

const renderedHtml = computed(() => DOMPurify.sanitize(markedInstance.parse(patchnotes) as string));
</script>

<style scoped>
.patch-notes-body {
  color: var(--dash-muted);
  line-height: 1.7;
}
.patch-notes-body :deep(:is(h1, h2, h3)) {
  margin: var(--sp-5) 0 var(--sp-2);
  color: var(--dash-text);
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: 0;
  text-transform: lowercase;
}
.patch-notes-body :deep(> :first-child) {
  margin-top: 0;
}
.patch-notes-body :deep(h1) {
  font-size: var(--fs-xl);
  color: var(--primary);
}
.patch-notes-body :deep(h2) {
  font-size: var(--fs-xl);
}
.patch-notes-body :deep(h3) {
  font-size: var(--fs-lg);
}
.patch-notes-body :deep(p) {
  margin: var(--sp-2) 0;
}
.patch-notes-body :deep(ul) {
  margin: var(--sp-2) 0;
  padding: 0;
  list-style: none;
}
.patch-notes-body :deep(li) {
  position: relative;
  margin: var(--sp-1) 0;
  padding-left: 2ch;
}
.patch-notes-body :deep(li)::before {
  position: absolute;
  left: 0;
  color: var(--primary);
  content: '>';
}
.patch-notes-body :deep(blockquote) {
  margin: var(--sp-3) 0;
  padding: var(--sp-1) var(--sp-4);
  border-left: 1px solid var(--dash-border-hover);
}
.patch-notes-body :deep(strong) {
  color: var(--dash-text);
}
.patch-notes-body :deep(hr) {
  margin: var(--sp-6) 0;
  border: 0;
  border-top: 1px solid var(--dash-border);
}
.patch-notes-body :deep(code) {
  color: var(--primary);
}
</style>
