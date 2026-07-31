// Augments VitePress's PageData with the field we add in
// `.vitepress/config.mts`'s `transformPageData` hook.
declare module 'vitepress' {
  interface PageData {
    readingTimeMinutes?: number
  }
}

export {}
