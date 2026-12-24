<script setup lang="ts">
import DefaultTheme from 'vitepress/theme'
import AiDisclosure from './components/AiDisclosure.vue'
import ReadingProgressBar from './components/ReadingProgressBar.vue'
import ReadingTime from './components/ReadingTime.vue'
import ShortcutsOverlay from './components/ShortcutsOverlay.vue'
import GlossaryTooltip from './GlossaryTooltip.vue'
import { isShortcutsHelpOpen, useKeyboardShortcuts } from './composables/useKeyboardShortcuts'

const { Layout } = DefaultTheme

useKeyboardShortcuts()
</script>

<template>
  <Layout>
    <template #layout-top>
      <ReadingProgressBar />
      <ShortcutsOverlay />
      <GlossaryTooltip />
    </template>
    <template #doc-before>
      <ReadingTime />
      <AiDisclosure />
    </template>
    <template #home-hero-actions-after>
      <AiDisclosure class="ai-disclosure-home" />
    </template>
    <template #nav-bar-content-after>
      <button
        class="shortcuts-hint"
        type="button"
        title="Keyboard shortcuts (?)"
        aria-label="Show keyboard shortcuts"
        @click="isShortcutsHelpOpen = true"
      >
        ?
      </button>
    </template>
  </Layout>
</template>

<style scoped>
.ai-disclosure-home {
  margin: 24px 0 0;
}

.shortcuts-hint {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  margin-left: 8px;
  border: 1px solid var(--vp-c-border);
  border-radius: 6px;
  background: transparent;
  color: var(--vp-c-text-2);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.shortcuts-hint:hover {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-brand-1);
}

@media (max-width: 767px) {
  .shortcuts-hint {
    display: none;
  }
}
</style>
