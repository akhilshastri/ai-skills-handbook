<script setup lang="ts">
import { useReadingProgress } from '../composables/useReadingProgress'

const progress = useReadingProgress()
</script>

<template>
  <div class="reading-progress-track" role="presentation">
    <div class="reading-progress-bar" :style="{ width: `${progress}%` }" />
  </div>
</template>

<style scoped>
.reading-progress-track {
  position: fixed;
  top: 0;
  left: 0;
  /* Above the nav bar (z-index-nav: 30) so it stays visible while scrolling. */
  z-index: 100;
  width: 100%;
  height: 3px;
  background: transparent;
  pointer-events: none;
}

.reading-progress-bar {
  height: 100%;
  background: linear-gradient(90deg, var(--vp-c-brand-2), var(--vp-c-brand-1));
  transition: width 0.1s linear;
}
</style>
