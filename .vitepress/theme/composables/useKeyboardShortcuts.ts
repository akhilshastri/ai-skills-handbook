import { useRouter } from 'vitepress'
import { onMounted, onUnmounted, ref } from 'vue'

// Shared across the whole app: the overlay component reads this, the
// composable below writes it.
export const isShortcutsHelpOpen = ref(false)

const isTypingTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

// VitePress's default theme already renders prev/next links at the bottom
// of every doc page (`.pager-link.prev` / `.pager-link.next`), computed from
// the sidebar. Reusing that DOM instead of recomputing prev/next ourselves
// keeps `[` / `]` navigation in sync with the sidebar automatically.
const getPagerHref = (direction: 'prev' | 'next'): string | null => {
  const link = document.querySelector<HTMLAnchorElement>(`.pager-link.${direction}`)
  return link?.getAttribute('href') ?? null
}

export const useKeyboardShortcuts = (): void => {
  const router = useRouter()

  const onKeydown = (event: KeyboardEvent): void => {
    if (isTypingTarget(event.target)) return
    if (event.metaKey || event.ctrlKey || event.altKey) return

    if (event.key === '?') {
      event.preventDefault()
      isShortcutsHelpOpen.value = !isShortcutsHelpOpen.value
      return
    }

    if (event.key === 'Escape' && isShortcutsHelpOpen.value) {
      isShortcutsHelpOpen.value = false
      return
    }

    if (event.key === '[' || event.key === ']') {
      const href = getPagerHref(event.key === '[' ? 'prev' : 'next')
      if (href) router.go(href)
    }
  }

  onMounted(() => window.addEventListener('keydown', onKeydown))
  onUnmounted(() => window.removeEventListener('keydown', onKeydown))
}
