# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this repository is

A Markdown documentation series — a how-to handbook for an intermediate-to-advanced developer ramping up on the skill set behind a specific "Agentic AI Engineer" job posting (core AI concepts, agentic frameworks, ML libraries, MCP, LLM app dev, API design, SW engineering practices, system/data architecture, plus market state and agent safety).

The Markdown is the product. A VitePress site renders it for reading — the site is presentation only, never a second copy of the content.

## Structure

- `README.md` — index: requirement → chapter map, foundations index, reading order, stats. Update whenever a doc is added, renamed, or its diagram/source counts change. Excluded from the site build (it would collide with `index.md`).
- `docs/NN-slug.md` — the chapters, `01`–`11`, in reading order. `01`–`08` map to the job posting; `09`–`11` are interview-driven additions.
- `docs/foundations/FNN-slug.md` — the prerequisite tier: the stack the chapters assume but don't teach. `F01`–`F08` are the original tier; `F09`–`F13` are the Python-depth tier (frameworks, internals, cross-language, packages).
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

`bun run docs:build` is the real quality gate. It fails the build on dead internal links, so it catches a whole class of silent breakage. Always run it after editing docs.

**Two things the build does *not* catch, so verify them separately:**

- **Mermaid is rendered client-side**, so invalid diagram syntax builds fine and breaks only in the browser. Load the page in a dev server and confirm the SVG rendered — searching the DOM for `Syntax error` inside `.mermaid` is the quick check.
- **Glossary fragment anchors are not validated.** VitePress checks that the *page* exists, not the `#anchor`. Extract the real `id="..."` values from `.vitepress/dist/**/*.html` and diff them against every link in `docs/GLOSSARY.md`.

**If `bun` crashes** with `Your Windows doesn't fully support CET`, it is the machine, not the project. Fall back to `node node_modules/vitepress/bin/vitepress.js build` (and `... dev --port NNNN`), which drives the same VitePress on the same `package.json`.

## Chapter authoring conventions

Every file in `docs/` starts with frontmatter holding a unique `description` of 100–160 characters, in double quotes. It becomes the page's search and link-preview text. After that, each file follows the same shape — match it:

1. **Overview** — one paragraph: what the topic is and why it matters for the role.
2. **Prerequisites** — which `docs/foundations/` docs to read, worded as "only if this is unfamiliar." Foundations are reference, never a gate in front of the series.
3. **"What you'll be able to do after this chapter"** — a concrete, skills-based bullet list.
4. **Intermediate → Advanced sections** — assume an experienced developer new to *this specific* topic. Never explain general programming.
5. **At least one Mermaid diagram.** Validate syntax: no bare-hyphenated or bare-spaced subgraph IDs (`subgraph Foo["Foo bar"]`, not `subgraph Foo bar`).
6. **"Sources & further reading"** — 6–12 links, each **fetched and confirmed live**, never guessed. Official docs first.
7. **"Hands-on project idea"** — one concrete mini-project.

Foundations docs use the same shape plus a **"Where this shows up in the handbook"** section back-linking the chapters that need them, and cap at ~6 sources. Three docs exceed that cap deliberately and say why in-doc: `docs/09` (every market claim must be individually traceable), `F09` (four frameworks), and `F13` (a dozen packages). Don't "fix" those down to six.

**Diagrams carry a shared colour palette.** Use `classDef` with these fills so meaning is consistent across docs — light fills with dark text, which stays readable in both light and dark mode:

```
classDef good  fill:#d4f4dd,stroke:#2d7a4a,color:#0f2e1d   /* correct path, fast path */
classDef bad   fill:#fde2e2,stroke:#c0392b,color:#3d1210   /* the trap, the blocked path */
classDef info  fill:#dbeafe,stroke:#2563eb,color:#0f2444   /* neutral step, entry point */
classDef ask   fill:#fef3c7,stroke:#d97706,color:#3d2a05   /* decision node */
classDef rare  fill:#ede9fe,stroke:#7c3aed,color:#2a1a4d   /* uncommon or external */
classDef inert fill:#e5e7eb,stroke:#6b7280,color:#1f2937   /* inactive, background */
```

Apply with a `class A,B good` statement rather than the `A:::good` shorthand — `:::` is also VitePress's custom-container syntax, and keeping them distinct avoids ambiguity.

## Rules that are easy to get wrong

- **Never write a URL you did not fetch.** This is the handbook's core promise. A plausible-looking dead link is worse than no link.
- **Foundations describe mechanisms first; a named tool earns a place only when it is a de-facto interface with a churn horizon measured in years.** HNSW, not a vector-DB comparison. The OTel spec, not an observability vendor. The rule exists to keep the tier stable while the agentic-AI market churns, so apply the *stability test*, not a keyword ban: WSGI/ASGI, Spark's execution model, and the CPython object model all pass, which is why `F09`–`F12` exist. Anything that can't pass gets labelled perishable in-doc, as `F13` is. Fast-moving product comparisons still belong in the numbered chapters, where the currency pass re-verifies them.
- **One owner per topic.** Context management and RAG live in `docs/05`. Evaluation lives in `05` and `07`. SSE and API design live in `06`. Vector build-vs-buy lives in `08`. Sandboxing lives in `10`. Index internals live in `F04`. Language features live in `F01`; the CPython runtime under them lives in `F11`. Framework mechanism lives in `F09`; distribution lives in `F10`; the cross-language comparison lives in `F12`; the non-ML package surface lives in `F13`. Everything else links rather than restates.
- **The vector-DB boundary is the easiest one to blur — five docs touch it.** `F04` owns index internals (HNSW/IVF/PQ, recall-vs-latency-vs-memory, pre- vs post-filtering as a *mechanism*). `docs/05` owns RAG and retrieval *strategy*. `docs/08` owns where the store sits architecturally, as one section. `F13` §6 owns *only* the Python client calls. **`docs/11` owns the store as a system** — selection, collection design, hybrid retrieval and reranking, real-time ingest, tenancy, compliance, DR, and migration. Check which one you're in before adding vector content; chapter 11 links to the other four rather than restating them.
- **`{{` breaks the build.** Vue parses it as an interpolation, even inside inline code. Put Go templates, GitHub Actions expressions, and Mermaid hexagon nodes in fenced blocks, or avoid the syntax.
- **Anchors are generated, not hand-written.** VitePress prefixes numeric-leading headings with `_` and turns `.` into `-`, so `### 3.2 Foo` becomes `#_3-2-foo`. Never guess an anchor — get it from the built HTML.
- **Adding a glossary term** means adding a row to `docs/GLOSSARY.md` and rebuilding. A wrong anchor there fails silently: the tooltip renders and simply doesn't jump.

## Working notes

- This space moves fast: framework versions, API details, spec revisions, and cloud agent-platform names change constantly. **Re-verify any version-specific claim against live sources** — never rely on prior session context or training data. A 2026-07-31 pass found a breaking MCP spec revision, a stale model lineup, a fabricated CLI command, and several moved documentation domains. A 2026-08-02 pass found two more relocations: Spark's Structured Streaming guide split into `/docs/latest/streaming/`, and the Pydantic docs moved to `pydantic.dev/docs/validation/latest/`.
- `docs/09-state-of-the-market.md`, `docs/11-vector-databases.md` §10, and `docs/foundations/F13-python-package-toolbelt.md` are all perishable and say so in-doc. Chapter 11 §10.6 carries its own re-verification checklist. Treat their specifics as needing a re-check.
- Current Claude model IDs used in examples: `claude-opus-5`, `claude-sonnet-5`, `claude-haiku-4-5-20251001`. There is no Haiku 5. `claude-sonnet-4-5` is legacy — don't reintroduce it.
- Versions confirmed live on 2026-08-02, for the F09–F13 tier: Python **3.14** is current stable (3.15 due 2026-10); free threading is *officially supported* per PEP 779 but still an opt-in `python3.14t` build, and the default build keeps the GIL. Django **6.0** is current but **5.2 is the LTS**. Flask **3.1.x**. Spark **4.2.0**, Scala 2.13 only, Java 17+.
- **README stats must be recounted, not carried forward.** The pre-existing "174 verified source links" was an overcount; the recounted figure is 206. Count with a script over the files rather than adjusting the old number.
