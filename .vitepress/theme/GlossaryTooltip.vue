<script setup lang="ts">
import { onMounted, onUnmounted, ref, nextTick } from 'vue'
import { withBase } from 'vitepress'

// Renders the hover card for terms wrapped by the glossary markdown plugin.
// One floating card is reused for every term rather than one per term.
//
// Hover alone is not enough: the card also opens on keyboard focus (terms are
// focusable) and on tap, since touch devices have no hover at all.

const visible = ref(false)
const term = ref('')
const definition = ref('')
const href = ref('')
const top = ref(0)
const left = ref(0)
const card = ref<HTMLElement | null>(null)

let anchorEl: HTMLElement | null = null
let hideTimer: ReturnType<typeof setTimeout> | null = null

const cancelHide = () => {
  if (hideTimer) {
    clearTimeout(hideTimer)
    hideTimer = null
  }
}

const hide = () => {
  cancelHide()
  visible.value = false
  anchorEl = null
}

const scheduleHide = () => {
  cancelHide()
  // Small grace period so the pointer can travel from the term into the card.
  hideTimer = setTimeout(hide, 160)
}

const position = async () => {
  await nextTick()
  if (!anchorEl || !card.value) return

  const a = anchorEl.getBoundingClientRect()
  const c = card.value.getBoundingClientRect()
  const margin = 10

  // Prefer above; flip below when there isn't room.
  let t = a.top - c.height - 8
  if (t < margin) t = a.bottom + 8

  // Keep the card inside the viewport at narrow widths.
  let l = a.left + a.width / 2 - c.width / 2
  l = Math.max(margin, Math.min(l, window.innerWidth - c.width - margin))

  top.value = t
  left.value = l
}

const show = (el: HTMLElement) => {
  cancelHide()
  anchorEl = el
  term.value = el.dataset.term ?? ''
  definition.value = el.dataset.def ?? ''
  // The markdown plugin emits a root-relative path. VitePress applies `base`
  // to markdown links but not to a raw data attribute, so it has to be applied
  // here — otherwise every "Read more" 404s when the site is served from a
  // subpath (e.g. GitHub Pages at /<repo>/).
  const raw = el.dataset.href ?? ''
  href.value = raw ? withBase(raw) : ''
  visible.value = true
  position()
}

const isTerm = (t: EventTarget | null): t is HTMLElement =>
  t instanceof HTMLElement && t.classList.contains('glossary-term')

const onOver = (e: Event) => isTerm(e.target) && show(e.target)
const onOut = (e: Event) => isTerm(e.target) && scheduleHide()
const onFocus = (e: Event) => isTerm(e.target) && show(e.target)
const onBlur = (e: Event) => isTerm(e.target) && scheduleHide()

// Touch: no hover, so the first tap opens the card instead of doing nothing.
const onClick = (e: Event) => {
  if (!isTerm(e.target)) return
  e.preventDefault()
  anchorEl === e.target ? hide() : show(e.target)
}

const onKey = (e: KeyboardEvent) => {
  if (e.key === 'Escape') hide()
  if ((e.key === 'Enter' || e.key === ' ') && isTerm(e.target)) {
    e.preventDefault()
    show(e.target)
  }
}

const onDocClick = (e: MouseEvent) => {
  if (isTerm(e.target)) return
  if (card.value?.contains(e.target as Node)) return
  hide()
}

onMounted(() => {
  document.addEventListener('mouseover', onOver)
  document.addEventListener('mouseout', onOut)
  document.addEventListener('focusin', onFocus)
  document.addEventListener('focusout', onBlur)
  document.addEventListener('click', onClick)
  document.addEventListener('click', onDocClick)
  document.addEventListener('keydown', onKey)
  window.addEventListener('scroll', hide, { passive: true })
  window.addEventListener('resize', hide)
})

onUnmounted(() => {
  document.removeEventListener('mouseover', onOver)
  document.removeEventListener('mouseout', onOut)
  document.removeEventListener('focusin', onFocus)
  document.removeEventListener('focusout', onBlur)
  document.removeEventListener('click', onClick)
  document.removeEventListener('click', onDocClick)
  document.removeEventListener('keydown', onKey)
  window.removeEventListener('scroll', hide)
  window.removeEventListener('resize', hide)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-show="visible"
      ref="card"
      class="glossary-card"
      role="tooltip"
      :style="{ top: `${top}px`, left: `${left}px` }"
      @mouseenter="cancelHide"
      @mouseleave="scheduleHide"
    >
      <p class="glossary-card__term">{{ term }}</p>
      <p class="glossary-card__def">{{ definition }}</p>
      <a v-if="href" class="glossary-card__link" :href="href" @click="hide">Read more →</a>
    </div>
  </Teleport>
</template>
