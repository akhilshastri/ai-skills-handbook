# Agentic AI Engineer Handbook

A how-to series for an **intermediate-to-advanced developer** ramping up on the skills behind a real "Agentic AI Engineer" job posting. Each chapter is self-contained, goes intermediate → advanced, and includes diagrams (Mermaid flowcharts/sequence diagrams) plus verified links to primary sources — no fabricated URLs.

## Job requirement → chapter map

| # | Job requirement (as posted) | Chapter |
|---|---|---|
| 1 | Core AI concepts: knowledge representation, automated planning, decision-making under uncertainty, multi-agent systems | [01 — Core AI & Agentic Concepts](docs/01-core-ai-agentic-concepts.md) |
| 2 | Hands-on frameworks: Google ADK, LangGraph, LangChain, AutoGen, CrewAI, n8n | [02 — Agentic Frameworks](docs/02-agentic-frameworks.md) |
| 3 | ML frameworks/libraries: TensorFlow, PyTorch, Scikit-Learn, NumPy, Pandas | [03 — ML Frameworks & Libraries](docs/03-ml-frameworks-and-libraries.md) |
| 4 | Creating, deploying, integrating MCPs into agentic systems | [04 — Model Context Protocol (MCP)](docs/04-model-context-protocol-mcp.md) |
| 5 | Deep familiarity with LLMs (ChatGPT, Claude, Gemini, Llama) in agentic systems | [05 — LLM Application Development](docs/05-llm-application-development.md) |
| 6 | Designing robust APIs for AI services | [06 — API Design for AI Services](docs/06-api-design-for-ai-services.md) |
| 7 | Git, CI/CD, testing, code review, agile, resiliency, security | [07 — Software Engineering Practices for AI Systems](docs/07-software-engineering-practices-for-ai.md) |
| 8 | Application/data architecture: API-first, microservices, event-driven, managed platforms | [08 — System & Data Architecture Patterns](docs/08-system-and-data-architecture-patterns.md) |

## Suggested reading order

```mermaid
flowchart TD
    A[01. Core AI & Agentic Concepts] --> B[02. Agentic Frameworks]
    B --> C[03. ML Frameworks & Libraries]
    B --> D[04. Model Context Protocol]
    C --> E[05. LLM Application Development]
    D --> E
    E --> F[06. API Design for AI Services]
    F --> G[07. SW Engineering Practices for AI]
    G --> H[08. System & Data Architecture Patterns]
```

1. **Foundations first** — [01](docs/01-core-ai-agentic-concepts.md) gives you the vocabulary (planning, uncertainty, multi-agent) that every framework in [02](docs/02-agentic-frameworks.md) is implementing under the hood.
2. **Framework + tooling layer** — [02](docs/02-agentic-frameworks.md), [03](docs/03-ml-frameworks-and-libraries.md), and [04](docs/04-model-context-protocol-mcp.md) can be read in any order once you've done 01; they cover the concrete tools you'll actually touch day to day.
3. **Model layer** — [05](docs/05-llm-application-development.md) ties frameworks + MCP together around the LLM itself: prompting, context, RAG, evaluation.
4. **Productionization** — [06](docs/06-api-design-for-ai-services.md), [07](docs/07-software-engineering-practices-for-ai.md), and [08](docs/08-system-and-data-architecture-patterns.md) cover what it takes to ship and operate what you built in the earlier chapters.

## What's in each chapter

Every chapter follows the same shape:

- **Overview** — what the topic is and why it matters for this role.
- **What you'll be able to do** — a concrete skills checklist.
- **Intermediate → Advanced sections** — explanations, code snippets, and at least one Mermaid diagram per chapter.
- **Sources & further reading** — 6–12 verified links, official docs first.
- **Hands-on project idea** — one mini-project to cement the chapter.

## Chapter stats

| Chapter | Diagrams | Sources |
|---|---|---|
| 01 — Core AI & Agentic Concepts | 4 | 8 |
| 02 — Agentic Frameworks | 5 | 12 |
| 03 — ML Frameworks & Libraries | 1 | 10 |
| 04 — Model Context Protocol (MCP) | 5 | 10 |
| 05 — LLM Application Development | 3 | 10 |
| 06 — API Design for AI Services | 3 | 8 |
| 07 — SW Engineering Practices for AI | 3 | 9 |
| 08 — System & Data Architecture Patterns | 3 | 9 |

## Notes on currency

Agentic-AI tooling moves fast. Where a chapter cites a specific product name, API, or platform (e.g. framework versions, cloud agent platforms), it was verified against live docs at time of writing rather than relying on stale training data — but re-check the linked source before relying on version-specific details, since this space changes month to month.
