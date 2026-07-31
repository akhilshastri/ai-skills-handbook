<script setup lang="ts">
import { useData } from 'vitepress'

const { page } = useData()
</script>

<template>
  <p v-if="page.readingTimeMinutes" class="reading-time">
    {{ page.readingTimeMinutes }} min read
  </p>
</template>

<style scoped>
.reading-time {
  margin: 0 0 16px;
  font-size: 13px;
  font-weight: 500;
  color: var(--vp-c-text-2);
}
</style>
