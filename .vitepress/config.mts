import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type DefaultTheme, type HeadConfig } from 'vitepress'
import { withMermaid } from 'vitepress-plugin-mermaid'
import { glossaryPlugin, loadGlossary } from './glossary'

// ---------------------------------------------------------------------------
// The docs are written by several agents working in parallel, so the file
// list under `docs/` is a moving target. Rather than hardcode a table of
// contents (which would go stale immediately), the sidebar and nav below are
// generated at config-load time by reading whatever actually exists on disk.
// ---------------------------------------------------------------------------

const currentDir = dirname(fileURLToPath(import.meta.url))
const docsDir = resolve(currentDir, '../docs')
const foundationsDir = resolve(docsDir, 'foundations')

// Turn "01-core-ai-agentic-concepts.md" into "Core Ai Agentic Concepts" as a
// fallback title, used only if a file has no H1 heading.
const titleCaseFromFilename = (filename: string): string =>
  filename
    .replace(/\.md$/i, '')
    .replace(/^[A-Za-z0-9]+-/, '')
    .replace(/-/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase())

// A page's sidebar title is its first H1 heading, matching what the reader
// actually sees at the top of the page.
const getPageTitle = (filePath: string, fallback: string): string => {
  const content = readFileSync(filePath, 'utf-8')
  const heading = content.match(/^#\s+(.+?)\s*$/m)
  return heading ? heading[1].trim() : fallback
}

// Markdown files directly inside `dir` (non-recursive), sorted numerically so
// "02-x.md" sorts before "10-x.md". Returns [] if the directory doesn't
// exist yet, so groups that haven't been written yet are simply omitted.
const listMarkdownFiles = (dir: string): string[] => {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((file) => file.toLowerCase().endsWith('.md'))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
}

const toSidebarItem = (dir: string, file: string, urlDir: string): DefaultTheme.SidebarItem => {
  const slug = file.replace(/\.md$/i, '')
  const filePath = resolve(dir, file)
  return {
    text: getPageTitle(filePath, titleCaseFromFilename(file)),
    link: `${urlDir}/${slug}`,
  }
}

const buildSidebar = (): DefaultTheme.SidebarItem[] => {
  const groups: DefaultTheme.SidebarItem[] = []

  const foundationFiles = listMarkdownFiles(foundationsDir)
  if (foundationFiles.length > 0) {
    groups.push({
      text: 'Foundations',
      collapsed: false,
      items: foundationFiles.map((file) => toSidebarItem(foundationsDir, file, '/docs/foundations')),
    })
  }

  const rootFiles = listMarkdownFiles(docsDir)
  const chapterFiles = rootFiles.filter((file) => /^\d/.test(file))
  const referenceFiles = rootFiles.filter((file) => !/^\d/.test(file))

  if (chapterFiles.length > 0) {
    groups.push({
      text: 'Chapters',
      collapsed: false,
      items: chapterFiles.map((file) => toSidebarItem(docsDir, file, '/docs')),
    })
  }

  if (referenceFiles.length > 0) {
    groups.push({
      text: 'Reference',
      collapsed: false,
      items: referenceFiles.map((file) => toSidebarItem(docsDir, file, '/docs')),
    })
  }

  return groups
}

// Top nav mirrors the sidebar groups, linking to the first page of each.
const buildNav = (sidebar: DefaultTheme.SidebarItem[]): DefaultTheme.NavItem[] => {
  const nav: DefaultTheme.NavItem[] = [{ text: 'Home', link: '/' }]
  for (const group of sidebar) {
    const firstLink = group.items?.[0]?.link
    if (group.text && firstLink) nav.push({ text: group.text, link: firstLink })
  }
  return nav
}

const sidebar = buildSidebar()

// ---------------------------------------------------------------------------
// Estimated reading time, computed per-page at build time and exposed on
// `page.readingTimeMinutes` for the theme to render (see theme/index.ts).
// ---------------------------------------------------------------------------

const WORDS_PER_MINUTE = 200

const estimateReadingMinutes = (raw: string): number => {
  const plainText = raw
    .replace(/^---[\s\S]*?---/, '') // frontmatter
    .replace(/```[\s\S]*?```/g, '') // fenced code blocks
    .replace(/`[^`]*`/g, '') // inline code
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '') // images
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // links -> visible text only
    .replace(/[#>*_~`|-]/g, ' ') // markdown punctuation
  const wordCount = plainText.split(/\s+/).filter(Boolean).length
  return Math.max(1, Math.round(wordCount / WORDS_PER_MINUTE))
}

// ---------------------------------------------------------------------------
// Search and link-preview tags. Each page's text comes from its own H1 and its
// frontmatter `description`, so there is no second list to keep in step.
// ---------------------------------------------------------------------------

const SITE_NAME = 'Agentic AI Engineer Handbook'
const SITE_URL = 'https://akhilshastri.github.io/ai-skills-handbook/'
const AUTHOR = { '@type': 'Person', name: 'Akhil Shastri', url: 'https://github.com/akhilshastri' }

const buildSeoHead = (relativePath: string, title: string, description: string): HeadConfig[] => {
  const isHome = relativePath === 'index.md'
  const url = SITE_URL + relativePath.replace(/(^|\/)index\.md$/, '$1').replace(/\.md$/, '.html')
  const image = `${SITE_URL}og.png`
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': isHome ? 'WebSite' : 'TechArticle',
    [isHome ? 'name' : 'headline']: title,
    description,
    url,
    image,
    inLanguage: 'en',
    author: AUTHOR,
    ...(isHome ? {} : { isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: SITE_URL } }),
  }
  return [
    ['link', { rel: 'canonical', href: url }],
    ['meta', { property: 'og:type', content: isHome ? 'website' : 'article' }],
    ['meta', { property: 'og:site_name', content: SITE_NAME }],
    ['meta', { property: 'og:title', content: title }],
    ['meta', { property: 'og:description', content: description }],
    ['meta', { property: 'og:url', content: url }],
    ['meta', { property: 'og:image', content: image }],
    ['meta', { property: 'og:image:width', content: '1200' }],
    ['meta', { property: 'og:image:height', content: '630' }],
    ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
    ['script', { type: 'application/ld+json' }, JSON.stringify(jsonLd).replace(/</g, '\\u003c')],
  ]
}

export default withMermaid(
  defineConfig({
    title: 'Agentic AI Engineer Handbook',
    description: 'A how-to series for an intermediate-to-advanced developer ramping up on the skills behind a real Agentic AI Engineer job posting.',
    base: '/ai-skills-handbook/',
    // `hostname` must include `base`, or every sitemap URL would 404.
    sitemap: {
      hostname: 'https://akhilshastri.github.io/ai-skills-handbook/',
    },
    // Google Search Console ownership check. Removing it revokes access.
    head: [
      ['meta', { name: 'google-site-verification', content: 'xTpSvV1VzbUvb1kNkKZDdgsVjgtn0fybDja8bMseRW8' }],
      ['meta', { name: 'author', content: 'Akhil Shastri' }],
    ],
    transformHead({ pageData, siteData }) {
      if (pageData.isNotFound || pageData.relativePath === '404.md') return []
      return buildSeoHead(
        pageData.relativePath,
        pageData.relativePath === 'index.md' ? SITE_NAME : pageData.title,
        pageData.description || siteData.description,
      )
    },
    srcDir: '.',
    // README.md would otherwise collide with index.md as the homepage; plan/
    // and CLAUDE.md are working notes for contributors, not reader content.
    srcExclude: ['plan/**', 'README.md', 'CLAUDE.md', 'node_modules/**'],

    markdown: {
      theme: {
        light: 'github-light',
        dark: 'github-dark-dimmed',
      },
      // Hover definitions, driven by docs/GLOSSARY.md. Loaded once here rather
      // than per-page; if the file is missing the plugin is a no-op so the
      // build still succeeds.
      config: (md) => {
        glossaryPlugin(md, loadGlossary(resolve(currentDir, '../docs/GLOSSARY.md')))
      },
    },

    themeConfig: {
      nav: buildNav(sidebar),
      sidebar,
      search: {
        provider: 'local',
      },
      outline: {
        level: [2, 3],
      },
    },

    transformPageData(pageData, { siteConfig }) {
      if (pageData.frontmatter.layout === 'home') return
      const filePath = resolve(siteConfig.srcDir, pageData.relativePath)
      if (!existsSync(filePath)) return
      const raw = readFileSync(filePath, 'utf-8')
      return { readingTimeMinutes: estimateReadingMinutes(raw) }
    },

    // vitepress-plugin-mermaid: this `theme` applies to light mode only. Dark
    // mode is switched automatically at render time whenever the page has
    // the `.dark` class (see node_modules/vitepress-plugin-mermaid's
    // Mermaid.vue), so no dark-specific theme needs to be set here.
    mermaid: {
      theme: 'default',
    },
  }),
)
