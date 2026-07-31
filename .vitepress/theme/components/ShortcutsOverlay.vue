<script setup lang="ts">
import { isShortcutsHelpOpen } from '../composables/useKeyboardShortcuts'

const shortcuts = [
  { keys: ['Ctrl', 'K'], macKeys: ['⌘', 'K'], description: 'Open search' },
  { keys: ['['], description: 'Go to the previous page' },
  { keys: [']'], description: 'Go to the next page' },
  { keys: ['?'], description: 'Toggle this shortcuts overlay' },
  { keys: ['Esc'], description: 'Close this overlay' },
]

const close = (): void => {
  isShortcutsHelpOpen.value = false
}
</script>

<template>
  <Teleport to="body">
    <div v-if="isShortcutsHelpOpen" class="shortcuts-backdrop" @click.self="close">
      <div class="shortcuts-dialog" role="dialog" aria-modal="true" aria-labelledby="shortcuts-title">
        <div class="shortcuts-header">
          <h2 id="shortcuts-title">Keyboard shortcuts</h2>
          <button class="shortcuts-close" type="button" aria-label="Close" @click="close">✕</button>
        </div>
        <ul class="shortcuts-list">
          <li v-for="shortcut in shortcuts" :key="shortcut.description">
            <span class="shortcuts-keys">
              <template v-if="shortcut.macKeys">
                <kbd>{{ shortcut.macKeys[0] }}</kbd><kbd>{{ shortcut.macKeys[1] }}</kbd>
                <span class="shortcuts-or">or</span>
                <kbd>{{ shortcut.keys[0] }}</kbd><kbd>{{ shortcut.keys[1] }}</kbd>
              </template>
              <template v-else>
                <kbd v-for="key in shortcut.keys" :key="key">{{ key }}</kbd>
              </template>
            </span>
            <span class="shortcuts-description">{{ shortcut.description }}</span>
          </li>
        </ul>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.shortcuts-backdrop {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--vp-backdrop-bg-color);
}

.shortcuts-dialog {
  width: 100%;
  max-width: 420px;
  margin: 0 24px;
  border-radius: 12px;
  background: var(--vp-c-bg-elv);
  box-shadow: var(--vp-shadow-4);
  padding: 24px;
}

.shortcuts-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.shortcuts-header h2 {
  margin: 0;
  border: none;
  padding: 0;
  font-size: 18px;
}

.shortcuts-close {
  border: none;
  background: transparent;
  color: var(--vp-c-text-2);
  cursor: pointer;
  font-size: 16px;
  line-height: 1;
  padding: 4px;
}

.shortcuts-close:hover {
  color: var(--vp-c-text-1);
}

.shortcuts-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.shortcuts-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 0;
  border-top: 1px solid var(--vp-c-divider);
}

.shortcuts-list li:first-child {
  border-top: none;
}

.shortcuts-keys {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.shortcuts-or {
  font-size: 12px;
  color: var(--vp-c-text-3);
  margin: 0 2px;
}

.shortcuts-description {
  color: var(--vp-c-text-2);
  font-size: 14px;
  text-align: right;
}

kbd {
  display: inline-block;
  min-width: 20px;
  padding: 2px 6px;
  border: 1px solid var(--vp-c-border);
  border-bottom-width: 2px;
  border-radius: 6px;
  background: var(--vp-c-bg-soft);
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
  text-align: center;
  color: var(--vp-c-text-1);
}
</style>
