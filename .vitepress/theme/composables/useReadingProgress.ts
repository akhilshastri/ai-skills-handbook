import { useRouter } from 'vitepress'
import { onMounted, onUnmounted, ref, type Ref } from 'vue'

// Percentage (0-100) of the page's vertical scroll position. The bar is
// mounted once in a persistent layout slot (it doesn't remount on
// client-side navigation), so it also re-syncs after each route change.
export const useReadingProgress = (): Ref<number> => {
  const progress = ref(0)
  const router = useRouter()

  const update = (): void => {
    const scrollable = document.documentElement.scrollHeight - window.innerHeight
    progress.value = scrollable > 0 ? Math.min(100, Math.max(0, (window.scrollY / scrollable) * 100)) : 0
  }

  onMounted(() => {
    update()
    window.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    router.onAfterRouteChange = update
  })

  onUnmounted(() => {
    window.removeEventListener('scroll', update)
    window.removeEventListener('resize', update)
  })

  return progress
}
