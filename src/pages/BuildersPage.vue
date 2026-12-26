<template>
  <q-page>
    <div class="m-page m-page--narrow">
      <PageHeader title="builders" />

      <div class="builders">
        <p class="m-prose">{{ buildersIntro }}</p>

        <dl class="builders-list">
          <div v-for="category in builderCategories" :key="category.id">
            <dt>{{ category.title }}</dt>
            <dd>
              <ul v-if="category.contributors.length">
                <li v-for="contributor in category.contributors" :key="contributor.name">
                  <strong>{{ contributor.name }}</strong> — {{ contributor.contribution }}
                </li>
              </ul>
              <template v-else>{{ category.description }}</template>
            </dd>
          </div>
        </dl>
        <p v-if="!hasContributors" class="m-prose">
          Individual contributor credits will be added here.
        </p>

        <section>
          <h2 class="m-section-title">third-party acknowledgements</h2>
          <p class="m-prose">
            Mourn also uses third-party fonts, libraries, and other dependencies, which belong to
            their respective creators. License notices are in the source repository's
            THIRD_PARTY.md.
          </p>
          <p class="m-prose">
            Mourn's messaging draws inspiration from the Signal Protocol. See the
            <a :href="signalDocsUrl" target="_blank" rel="noopener noreferrer">
              Signal Protocol documentation</a
            >. Mourn is not affiliated with or endorsed by Signal. This acknowledgement does not
            imply interoperability with Signal or a security audit by Signal.
          </p>
        </section>
      </div>
    </div>
  </q-page>
</template>

<script setup lang="ts">
import PageHeader from 'src/components/PageHeader.vue';
import { builderCategories, buildersIntro, signalDocsUrl } from 'src/content/builders';

const hasContributors = builderCategories.some((category) => category.contributors.length > 0);
</script>

<style scoped>
.builders {
  display: flex;
  flex-direction: column;
  gap: var(--sp-5);
}

.builders p {
  margin: 0;
}

.builders p + p {
  margin-top: var(--sp-3);
}

.builders a {
  color: var(--primary);
}

.builders-list {
  margin: 0;
  border: 1px solid var(--dash-border);
  background: var(--dash-panel);
}

.builders-list > div {
  display: grid;
  grid-template-columns: 160px 1fr;
  gap: var(--sp-4);
  padding: var(--sp-3) var(--sp-4);
}

.builders-list > div + div {
  border-top: 1px solid var(--dash-border);
}

.builders-list dt {
  color: var(--dash-text);
  font-weight: 600;
  text-transform: lowercase;
}

.builders-list dd {
  margin: 0;
  color: var(--dash-muted);
}

.builders-list ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

@media (max-width: 600px) {
  .builders-list > div {
    grid-template-columns: 1fr;
    gap: var(--sp-1);
  }
}
</style>
