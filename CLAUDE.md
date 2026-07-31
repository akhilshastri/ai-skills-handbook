# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this repository is

A Markdown documentation series — a how-to handbook for an intermediate-to-advanced developer ramping up on the skill set behind a specific "Agentic AI Engineer" job posting (core AI concepts, agentic frameworks, ML libraries, MCP, LLM app dev, API design, SW engineering practices, system/data architecture, plus market state and agent safety).

The Markdown is the product. A VitePress site renders it for reading — the site is presentation only, never a second copy of the content.

## Structure

- `README.md` — index: requirement → chapter map, foundations index, reading order, stats. Update whenever a doc is added, renamed, or its diagram/source counts change. Excluded from the site build (it would collide with `index.md`).
- `docs/NN-slug.md` — the chapters, `01`–`10`, in reading order.
- `docs/foundations/FNN-slug.md` — the prerequisite tier: the stack the chapters assume but don't teach.
- `docs/GLOSSARY.md` — one table, `| Term | Definition | Deep dive |`. Single source of truth for the site's hover definitions.
- `plan/NN-plan-name.md` — the plan behind each documentation initiative. Excluded from the site build.
- `.vitepress/` — site config, theme, and the glossary plugin.

## Running the site

**Use bun, never node/npm** (node works as a fallback on the same `package.json`, but bun is the default here).

```bash
bun install
bun run docs:dev       # local dev server
bun run docs:build     # must pass with ZERO errors before any change is done
bun run docs:preview   # serve the static build (SPA — file:// will not work)
```

`bun run docs:build` is the real quality gate. It fails the build on dead internal links and on invalid Mermaid, so it catches a whole class of silent breakage. Always run it after editing docs.

## Chapter authoring conventions

Every file in `docs/` follows the same shape — match it:

1. **Overview** — one paragraph: what the topic is and why it matters for the role.
2. **Prerequisites** — which `docs/foundations/` docs to read, worded as "only if this is unfamiliar." Foundations are reference, never a gate in front of the series.
3. **"What you'll be able to do after this chapter"** — a concrete, skills-based bullet list.
4. **Intermediate → Advanced sections** — assume an experienced developer new to *this specific* topic. Never explain general programming.
5. **At least one Mermaid diagram.** Validate syntax: no bare-hyphenated or bare-spaced subgraph IDs (`subgraph Foo["Foo bar"]`, not `subgraph Foo bar`).
6. **"Sources & further reading"** — 6–12 links, each **fetched and confirmed live**, never guessed. Official docs first.
7. **"Hands-on project idea"** — one concrete mini-project.

Foundations docs use the same shape plus a **"Where this shows up in the handbook"** section back-linking the chapters that need them, and cap at ~6 sources.

## Rules that are easy to get wrong

- **Never write a URL you did not fetch.** This is the handbook's core promise. A plausible-looking dead link is worse than no link.
- **Foundations describe mechanisms, not products.** HNSW, not a vector-DB comparison. The OTel spec, not an observability vendor. Product comparisons belong in the numbered chapters, where the currency pass re-verifies them. This is what keeps the foundations tier stable.
- **One owner per topic.** Context management and RAG live in `docs/05`. Evaluation lives in `05` and `07`. SSE lives in `06`. Vector build-vs-buy lives in `08`. Sandboxing lives in `10`. Index internals live in `F04`. Everything else links rather than restates.
- **`{{` breaks the build.** Vue parses it as an interpolation, even inside inline code. Put Go templates, GitHub Actions expressions, and Mermaid hexagon nodes in fenced blocks, or avoid the syntax.
- **Anchors are generated, not hand-written.** VitePress prefixes numeric-leading headings with `_` and turns `.` into `-`, so `### 3.2 Foo` becomes `#_3-2-foo`. Never guess an anchor — get it from the built HTML.
- **Adding a glossary term** means adding a row to `docs/GLOSSARY.md` and rebuilding. A wrong anchor there fails silently: the tooltip renders and simply doesn't jump.

## Working notes

- This space moves fast: framework versions, API details, spec revisions, and cloud agent-platform names change constantly. **Re-verify any version-specific claim against live sources** — never rely on prior session context or training data. A 2026-07-31 pass found a breaking MCP spec revision, a stale model lineup, a fabricated CLI command, and several moved documentation domains.
- `docs/09-state-of-the-market.md` is a dated snapshot with its own re-verification checklist. Treat it as perishable.
- Current Claude model IDs used in examples: `claude-opus-5`, `claude-sonnet-5`, `claude-haiku-4-5-20251001`. There is no Haiku 5. `claude-sonnet-4-5` is legacy — don't reintroduce it.
