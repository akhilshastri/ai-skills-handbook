<script setup lang="ts">
const note = 'Drafted with AI agents, directed by Akhil Shastri'
const detailsUrl = 'https://github.com/akhilshastri/ai-skills-handbook#ai-assistance'
</script>

<template>
  <p class="ai-disclosure">
    <a :href="detailsUrl" target="_blank" rel="noopener" :title="note">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 7V3.5M6 7h12v12H6zM3 11.5v3M21 11.5v3M9.5 11.5h.01M14.5 11.5h.01M9.5 15.5h5" />
      </svg>
      AI-assisted
    </a>
    <span>{{ note }}</span>
  </p>
</template>

<style scoped>
.ai-disclosure {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  margin: 0 0 20px;
  font-size: 13px;
  line-height: 1.5;
  color: var(--vp-c-text-2);
}

.ai-disclosure a {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px 3px 8px;
  border-radius: 6px;
  background: var(--vp-c-default-soft);
  color: var(--vp-c-text-1);
  font-weight: 500;
}

.ai-disclosure a:hover {
  color: var(--vp-c-brand-1);
}

.ai-disclosure svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>
