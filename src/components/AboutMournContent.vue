<template>
  <div class="about-content">
    <MournLogoInline class="about-logo" />

    <section>
      <h2 class="m-section-title">what's mourn?</h2>
      <p class="m-prose">
        Mourn is a private social ecosystem that is actively growing. It's a place where you can
        have genuine human connection and improve as a person while doing so.
      </p>
      <ul class="about-features">
        <li><strong>profiles</strong><span>your own page at mourn.live/{username}</span></li>
        <li><strong>archives</strong><span>essays, guides and research</span></li>
        <li><strong>graveyard</strong><span>a 3D universe where a message becomes a star</span></li>
        <li>
          <strong>desktop app</strong><span>end-to-end encrypted messaging with friends</span>
        </li>
      </ul>
    </section>

    <section>
      <h2 class="m-section-title">what's our goal?</h2>
      <div class="m-prose">
        <p>
          The internet is now filled with ads, AI slop, propaganda, psychological warfare, and
          algorithms that mentally abuse the user. (And of course subscriptions everywhere.) The
          Archives expose these systems, along with ways to break out of them.
        </p>
        <p>
          Mourn is meant to be the safe space on the internet where you don't have to worry about
          any of that. Everything on it is <strong>free</strong>. We don't want your money, all we
          want is you to improve as a person and in turn improve the communities you interact with.
        </p>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import MournLogoInline from 'src/components/icons/MournLogoInline.vue';
</script>

<style scoped>
.about-content {
  display: flex;
  flex-direction: column;
  gap: var(--sp-6);
}

.about-logo {
  width: 96px;
  height: 96px;
  color: var(--primary);
}

.about-content p {
  margin: 0 0 var(--sp-3);
}

.about-content strong {
  color: var(--dash-text);
  font-weight: 600;
}

.about-features {
  margin: var(--sp-4) 0 0;
  padding: 0;
  border: 1px solid var(--dash-border);
  background: var(--dash-panel);
  list-style: none;
}

.about-features li {
  display: grid;
  grid-template-columns: 140px 1fr;
  gap: var(--sp-4);
  padding: var(--sp-3) var(--sp-4);
  color: var(--dash-muted);
}

.about-features li + li {
  border-top: 1px solid var(--dash-border);
}

@media (max-width: 600px) {
  .about-features li {
    grid-template-columns: 1fr;
    gap: 0;
  }
}
</style>
