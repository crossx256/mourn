<template>
  <div class="not-found fullscreen">
    <div class="not-found-code">404</div>
    <p class="m-prose">nothing here.</p>
    <router-link class="m-btn" to="/">back to home</router-link>
  </div>
</template>

<style scoped>
.not-found {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--sp-4);
  background: var(--dash-bg);
}

.not-found-code {
  color: var(--primary);
  font-size: clamp(72px, 16vw, 144px);
  font-weight: 600;
  line-height: 1;
}

.not-found p {
  margin: 0;
}
</style>
