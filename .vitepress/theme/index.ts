import DefaultTheme from 'vitepress/theme'
import type { Theme } from 'vitepress'
import Layout from './Layout.vue'
import './custom.css'

// `./types.d.ts` augments VitePress's PageData type; picked up automatically
// by tsconfig's `include`, no explicit import needed.

export default {
  extends: DefaultTheme,
  Layout,
} satisfies Theme
