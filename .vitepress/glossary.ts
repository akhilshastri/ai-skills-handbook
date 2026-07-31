import { existsSync, readFileSync } from 'node:fs'
import type MarkdownIt from 'markdown-it'
import type Token from 'markdown-it/lib/token.mjs'

// ---------------------------------------------------------------------------
// Glossary hover definitions.
//
// `docs/GLOSSARY.md` is the single source of truth: one Markdown table of
// `| Term | Definition | Deep dive |`. This plugin parses it at build time and
// wraps the FIRST occurrence of each term on each page in a hoverable span.
//
// Terms stay plain text in the raw Markdown, so the .md files remain readable
// on their own — the tooltip is purely a rendering-time addition.
// ---------------------------------------------------------------------------

export interface GlossaryEntry {
  term: string
  definition: string
  href: string
}

const ROW = /^\|([^|]+)\|([^|]+)\|([^|]+)\|\s*$/
const LINK = /\[([^\]]*)\]\(([^)]+)\)/

/** An acronym is matched case-sensitively; everything else case-insensitively. */
const isAcronym = (term: string) => /^[A-Z][A-Za-z0-9.@]*$/.test(term) && term === term.toUpperCase()

export const loadGlossary = (path: string): GlossaryEntry[] => {
  if (!existsSync(path)) return []

  const entries: GlossaryEntry[] = []
  for (const line of readFileSync(path, 'utf-8').split('\n')) {
    const m = line.match(ROW)
    if (!m) continue

    const term = m[1].trim()
    const definition = m[2].trim()
    const deepDive = m[3].trim()

    // Skip the header row and the |---|---|---| separator.
    if (!term || term === 'Term' || /^-+$/.test(term)) continue

    const link = deepDive.match(LINK)
    if (!link) {
      throw new Error(
        `[glossary] Row for "${term}" has no [text](link) in its "Deep dive" column. ` +
          `Every term needs somewhere to point.`
      )
    }
    entries.push({ term, definition, href: link[2] })
  }

  if (entries.length === 0) {
    throw new Error(
      `[glossary] Parsed ${path} but found no term rows. The table must be ` +
        `| Term | Definition | Deep dive | with a --- separator row.`
    )
  }

  // Longest first, so "classic RAG" wins over "RAG".
  return entries.sort((a, b) => b.term.length - a.term.length)
}

const escapeAttr = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Vue compiles rendered markdown as a template, so a literal `{{` in a
// definition would become an interpolation. Break it up defensively.
const defuseMustache = (s: string) => s.replace(/{{/g, '{&#123;')

const buildMatcher = (entry: GlossaryEntry) => {
  const escaped = entry.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // \b doesn't work when a term ends in punctuation (e.g. "asyncio.gather"),
  // so use explicit boundaries that also refuse mid-word matches.
  return new RegExp(`(^|[^\\w-])(${escaped})(?![\\w-])`, isAcronym(entry.term) ? '' : 'i')
}

export const glossaryPlugin = (md: MarkdownIt, entries: GlossaryEntry[]) => {
  if (entries.length === 0) return

  const matchers = entries.map((e) => ({ entry: e, re: buildMatcher(e) }))

  md.core.ruler.push('glossary_terms', (state) => {
    const src: string = state.env?.relativePath ?? ''
    // Never annotate the glossary page itself — every term is defined there.
    if (src.includes('GLOSSARY')) return

    const used = new Set<string>()
    const tokens: Token[] = state.tokens
    let inHeading = false

    for (const block of tokens) {
      if (block.type === 'heading_open') inHeading = true
      if (block.type === 'heading_close') inHeading = false
      // `fence` and `code_block` never carry `children`, so they're skipped
      // automatically by the check below.
      if (block.type !== 'inline' || inHeading || !block.children) continue

      let linkDepth = 0
      const rebuilt: Token[] = []

      for (const child of block.children) {
        if (child.type === 'link_open') linkDepth++
        if (child.type === 'link_close') linkDepth--

        // Only plain text outside links is eligible. `code_inline` and
        // `html_inline` are left untouched.
        if (child.type !== 'text' || linkDepth > 0) {
          rebuilt.push(child)
          continue
        }

        let text = child.content
        let replaced = false

        for (const { entry, re } of matchers) {
          if (used.has(entry.term)) continue
          const m = text.match(re)
          if (!m || m.index === undefined) continue

          const start = m.index + m[1].length
          const end = start + m[2].length
          const before = text.slice(0, start)
          const matchedText = text.slice(start, end)
          const after = text.slice(end)

          if (before) {
            const t = new state.Token('text', '', 0)
            t.content = before
            rebuilt.push(t)
          }

          const span = new state.Token('html_inline', '', 0)
          span.content =
            `<span class="glossary-term" tabindex="0" role="button" ` +
            `aria-label="${escapeAttr(entry.term)}: ${escapeAttr(entry.definition)}" ` +
            `data-term="${escapeAttr(entry.term)}" ` +
            `data-def="${escapeAttr(defuseMustache(entry.definition))}" ` +
            `data-href="${escapeAttr(entry.href)}">${matchedText}</span>`
          rebuilt.push(span)

          used.add(entry.term)

          // Continue scanning the remainder for *other* terms.
          text = after
          replaced = true
        }

        if (text) {
          const t = new state.Token('text', '', 0)
          t.content = text
          rebuilt.push(t)
        }
        if (!replaced && !text) rebuilt.push(child)
      }

      block.children = rebuilt
    }
  })
}
