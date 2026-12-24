# Agentic AI Engineer Handbook

A how-to series for an **intermediate-to-advanced developer** ramping up on the skills behind a real "Agentic AI Engineer" job posting.

Two tiers: **chapters** cover the job requirements themselves, **foundations** cover the stack those chapters assume you already have. Every chapter is self-contained, goes intermediate → advanced, includes Mermaid diagrams, and links only to sources that were fetched and confirmed live — no guessed URLs.

## Reading it

```bash
bun install
bun run docs:dev     # http://localhost:5173
```

You get offline full-text search (`Ctrl`/`Cmd`+`K`), rendered diagrams, syntax highlighting, dark mode, `?` for keyboard shortcuts, and hover definitions on technical terms. `bun run docs:build && bun run docs:preview` builds and serves the static site — note it's an SPA, so opening `dist/index.html` over `file://` will not work.

The Markdown under `docs/` is the single source of truth and stays readable on its own; the site renders it, nothing is authored twice. npm/node works as a drop-in on the same `package.json` if you prefer.

## Job requirement → chapter map

| # | Job requirement (as posted) | Chapter |
|---|---|---|
| 1 | Core AI concepts: knowledge representation, automated planning, decision-making under uncertainty, multi-agent systems | [01 — Core AI & Agentic Concepts](docs/01-core-ai-agentic-concepts.md) |
| 2 | Hands-on frameworks: Google ADK, LangGraph, LangChain, AutoGen, CrewAI, n8n | [02 — Agentic Frameworks](docs/02-agentic-frameworks.md) |
| 3 | ML frameworks/libraries: TensorFlow, PyTorch, Scikit-Learn, NumPy, Pandas | [03 — ML Frameworks & Libraries](docs/03-ml-frameworks-and-libraries.md) |
| 4 | Creating, deploying, integrating MCPs into agentic systems | [04 — Model Context Protocol (MCP)](docs/04-model-context-protocol-mcp.md) |
| 5 | Deep familiarity with LLMs (ChatGPT, Claude, Gemini, Llama) in agentic systems | [05 — LLM Application Development](docs/05-llm-application-development.md) |
| 6 | Designing robust APIs for AI services | [06 — API Design for AI Services](docs/06-api-design-for-ai-services.md) |
| 7 | Git, CI/CD, testing, code review, agile, resiliency, security | [07 — Software Engineering Practices for AI](docs/07-software-engineering-practices-for-ai.md) |
| 8 | Application/data architecture: API-first, microservices, event-driven, managed platforms | [08 — System & Data Architecture Patterns](docs/08-system-and-data-architecture-patterns.md) |
| — | *Not in the posting, but asked about in interviews* | [09 — State of the Market](docs/09-state-of-the-market.md) · [10 — Running Agents Safely](docs/10-running-agents-safely.md) · [11 — Vector Databases](docs/11-vector-databases.md) |

## Foundations — the stack the chapters assume

A "React" requirement really means JavaScript, the build tooling, and the surrounding ecosystem. Same here: the chapters teach the named skills, and these teach the substrate underneath them. **Read one only when a chapter's Prerequisites block says you need it** — they're reference, not a prologue.

| Doc | What it covers | Feeds |
|---|---|---|
| [F01 — Python for AI Engineering](docs/foundations/F01-python-for-ai-engineering.md) | Type hints, Pydantic v2, decorators, asyncio, `uv`, pytest | 02, 03, 04, 06, 07 |
| [F02 — TypeScript for AI Services](docs/foundations/F02-typescript-for-ai-services.md) | Zod → JSON Schema, discriminated unions, async iterators | 04 |
| [F03 — Inside the Model](docs/foundations/F03-inside-the-model.md) | Tokens, BPE, attention, the KV cache, sampling, quantization, LoRA | 01, 03, 05 |
| [F04 — Embeddings & Vector Indexes](docs/foundations/F04-embeddings-and-vector-indexes.md) | Embedding geometry, HNSW/IVF/PQ, recall vs. latency vs. memory | 01, 05, 08 |
| [F05 — Document Ingestion & Index Freshness](docs/foundations/F05-document-ingestion-and-index-freshness.md) | PDF/HTML/table parsing, chunk boundaries, re-indexing, deletion | 05 |
| [F06 — Auth, Identity & Secrets](docs/foundations/F06-auth-identity-and-secrets.md) | OAuth 2.1, PKCE, MCP authorization, CIMD, JWTs, secrets | 04, 06, 10 |
| [F07 — Containers & Deployment](docs/foundations/F07-containers-and-deployment.md) | Images, model weights, readiness vs. liveness, Kubernetes when | 07, 08, 10 |
| [F08 — Observability & Tracing](docs/foundations/F08-observability-and-tracing.md) | OTel GenAI conventions, agent-loop spans, token/cost metrics | 07, 08 |
| [F09 — Python Web Frameworks](docs/foundations/F09-python-web-frameworks.md) | WSGI vs ASGI, FastAPI DI & lifespan, Flask contexts, Django async ORM, Streamlit's rerun model, worker sizing | 02, 06, 07, 08 |
| [F10 — PySpark & Distributed Data](docs/foundations/F10-pyspark-and-distributed-data.md) | Driver/executor, the shuffle boundary, skew, Arrow UDFs, `mapInPandas` for batch embedding, Structured Streaming | 03, 05, 08 |
| [F11 — Python Internals & Interview Scenarios](docs/foundations/F11-python-internals-and-interview-scenarios.md) | Object model, descriptors, MRO, the GIL & free threading, refcount vs cycle GC, performance idioms, interview drills | 02, 03, 07 |
| [F12 — Python vs JavaScript/TypeScript](docs/foundations/F12-python-vs-javascript-typescript.md) | Structural vs nominal typing, type erasure, concurrency models, prototypes vs MRO, the gotcha table, packaging | 04, 06 |
| [F13 — The Python Package Toolbelt](docs/foundations/F13-python-package-toolbelt.md) | `httpx`, `tenacity`, `pydantic-settings`, Polars/DuckDB, SQLAlchemy 2.0, vector-store clients, `ruff`, `structlog` | 02, 05, 06, 07 |
| [F14 — Python for JavaScript Developers](docs/foundations/F14-python-for-javascript-developers.md) | Control flow, `switch`'s Python replacements, collections, functions, classes, generators, and `asyncio` — taught from JS, syntax first | F01, F11, F12 |

Plus [GLOSSARY.md](docs/GLOSSARY.md) — every term defined once, and the source of the site's hover definitions.

**F09–F13 are the Python-depth tier**, added 2026-08-02. F01 teaches the language features this stack uses; these five cover the frameworks built on them, the runtime underneath them, the cross-language comparison around them, and the packages beside them. One caveat worth stating up front: [F13](docs/foundations/F13-python-package-toolbelt.md) names products rather than mechanisms, so it is **deliberately marked perishable** — it ages like chapter 09, not like the rest of the foundations tier.

**F14, added 2026-08-16, is the on-ramp before all of the above.** F01 and F12 both explicitly assume Python fluency; F14 is what to read first if you don't have it yet — Python syntax taught in the order a JavaScript or Node developer needs it, with JS side by side at every step.

## Suggested reading order

The chapters are the spine. Foundations hang off them.

```mermaid
flowchart TD
    A[01. Core AI & Agentic Concepts] --> B[02. Agentic Frameworks]
    B --> C[03. ML Frameworks & Libraries]
    B --> D[04. Model Context Protocol]
    C --> E[05. LLM Application Development]
    D --> E
    E --> K[11. Vector Databases]
    E --> F[06. API Design for AI Services]
    F --> G[07. SW Engineering Practices]
    G --> H[08. System & Data Architecture]
    K --> H
    H --> I[10. Running Agents Safely]
    I --> J[09. State of the Market]
```

1. **Foundations first** — [01](docs/01-core-ai-agentic-concepts.md) gives you the vocabulary every framework in [02](docs/02-agentic-frameworks.md) implements underneath.
2. **Framework + tooling layer** — [02](docs/02-agentic-frameworks.md), [03](docs/03-ml-frameworks-and-libraries.md), [04](docs/04-model-context-protocol-mcp.md) in any order once you've done 01.
3. **Model layer** — [05](docs/05-llm-application-development.md) ties frameworks and MCP together around the LLM: prompting, context, RAG, evaluation. [11](docs/11-vector-databases.md) follows directly from it if you're building retrieval, and goes deep on the store 05 treats as a black box.
4. **Productionization** — [06](docs/06-api-design-for-ai-services.md), [07](docs/07-software-engineering-practices-for-ai.md), [08](docs/08-system-and-data-architecture-patterns.md).
5. **Then safety, then the market** — [10](docs/10-running-agents-safely.md) needs the whole stack in your head to land. [09](docs/09-state-of-the-market.md) is best read last and re-read often.

## What's in each chapter

- **Overview** — what the topic is and why it matters for this role.
- **Prerequisites** — which foundations docs to read *only if* the topic is unfamiliar.
- **What you'll be able to do** — a concrete skills checklist.
- **Intermediate → Advanced sections** — explanations, code, and diagrams.
- **Sources & further reading** — verified links, official docs first.
- **Hands-on project idea** — one mini-project to cement it.

## Stats

| Chapter | Diagrams | Sources | | Foundations | Diagrams | Sources |
|---|---|---|---|---|---|---|
| 01 — Core AI & Agentic Concepts | 4 | 8 | | F01 — Python | 2 | 6 |
| 02 — Agentic Frameworks | 5 | 14 | | F02 — TypeScript | 1 | 5 |
| 03 — ML Frameworks & Libraries | 4 | 10 | | F03 — Inside the Model | 1 | 6 |
| 04 — Model Context Protocol | 5 | 11 | | F04 — Embeddings & Vector Indexes | 2 | 6 |
| 05 — LLM Application Development | 3 | 10 | | F05 — Document Ingestion | 1 | 6 |
| 06 — API Design for AI Services | 3 | 9 | | F06 — Auth, Identity & Secrets | 1 | 8 |
| 07 — SW Engineering Practices | 3 | 10 | | F07 — Containers & Deployment | 1 | 6 |
| 08 — System & Data Architecture | 3 | 14 | | F08 — Observability & Tracing | 1 | 6 |
| 09 — State of the Market | 2 | 17 | | F09 — Python Web Frameworks | 5 | 10 |
| 10 — Running Agents Safely | 3 | 12 | | F10 — PySpark & Distributed Data | 3 | 7 |
| 11 — Vector Databases | 4 | 12 | | F11 — Python Internals | 6 | 8 |
| | | | | F12 — Python vs JS/TS | 3 | 6 |
| | | | | F13 — Python Package Toolbelt | 1 | 11 |
| | | | | F14 — Python for JS Developers | 3 | 10 |

**25 docs · 70 diagrams · 228 verified source links · 155 glossary terms.**

Counts recounted from the files on 2026-08-16 rather than carried forward — the previous total of 174 source links was an overcount, corrected 2026-08-02.

Four docs carry more sources than the 6–12 house convention, each on purpose. Chapter 09's entire value is that every claim about a fast-moving market is individually traceable, and chapter 11 cites each product claim to that product's own docs rather than to a comparison. F09 covers four frameworks, and F13 covers a dozen packages; neither can be sourced honestly inside six links.

## AI assistance

This handbook is AI-assisted: the docs were drafted with AI agents, directed by Akhil Shastri. Each page carries the same label.

## Notes on currency

Agentic-AI tooling moves month to month. Everything version-specific here was re-verified against live sources on **2026-07-31**, and the Python-depth tier (F09–F13) on **2026-08-02** — not carried over from a previous session or from model training data. Those passes caught real drift, including a breaking MCP spec revision, a stale model lineup, and several moved or dead documentation links. The August pass found two more moved domains: Spark's Structured Streaming guide split into sub-pages, and the Pydantic docs moved host again.

Three things to re-check before relying on them:

- **[09 — State of the Market](docs/09-state-of-the-market.md)** is a dated snapshot and ages in weeks, not years. It ships with its own "How to re-verify this chapter" checklist for exactly that reason.
- **[F13 — The Python Package Toolbelt](docs/foundations/F13-python-package-toolbelt.md)** names products rather than mechanisms, and says so in its own header. Section 1 — how to audit a dependency — is the part with a long shelf life.
- **The rest of the foundations tier is deliberately product-light** — mechanisms, not vendors (HNSW rather than a vector-DB comparison, the OTel spec rather than a tool). That's what keeps it stable while the chapters churn. F09 and F10 name frameworks, but WSGI/ASGI and Spark's execution model are the durable content underneath them.
