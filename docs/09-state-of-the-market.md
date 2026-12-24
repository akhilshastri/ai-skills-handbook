---
description: "A dated snapshot of the agentic AI market: frameworks, models, protocols and what changed, with a source for each claim and steps to re-verify it."
---

# State of the Market

**Last verified: 2026-07-31**

## Overview

Everything else in this handbook teaches you concepts and mechanics that stay true for years. This chapter does the opposite job: it pins down where agentic AI actually stands on one specific day, so you can walk into an interview without describing a world that stopped existing two quarters ago. That failure mode is common and it is obvious to the person across the table — candidates confidently explain the MCP `initialize` handshake that was removed three days before their interview, propose building on a framework that entered maintenance mode last October, or quote a model price that was an introductory rate which expired. The material below is a dated snapshot with a citation behind every version, date, price, and status claim. It is deliberately built to be thrown away and rebuilt: the final section is a re-verification checklist that turns the refresh into a 30-minute job. Treat this chapter the way you'd treat a lockfile, not a textbook.

::: warning
The model tables in section 1 are the shortest-lived content in this handbook. Frontier lineups shipped in April, May, June, and July 2026 alone. One concrete example of how fast the numbers rot: Claude Sonnet 5's listed price is an **introductory** rate that reverts on 2026-08-31 — 31 days after this chapter's verification date. Re-check prices before quoting any of them.
:::

## What you'll be able to do after this chapter

- Name the current frontier lineups from Anthropic, OpenAI, and Google with correct model IDs, context limits, and prices — and know which of those facts is likeliest to be wrong by the time you read them.
- Explain what "thinking" means on each vendor's API today (`effort`, `reasoning.effort`, `thinking_level`) instead of describing the token-budget parameter that all three have moved away from.
- Give a defensible answer to "what would you *not* start a new production agent on today, and why" — with the specific deprecation that justifies each answer.
- Describe MCP's 2026-07-28 stateless rewrite and say what it broke, rather than describing the stateful protocol most tutorials still teach.
- Separate protocols with real, checkable adoption from ones with press-release adoption.
- Recognise the common shape of AWS, Microsoft, and Google managed agent platforms so a rebrand doesn't invalidate what you know.
- Map what agentic-AI job postings actually ask for onto the chapters of this handbook.
- Re-verify this entire chapter yourself in about half an hour.

---

## 1. Models

### 1.1 Anthropic — the Claude 5 family

| Model | API ID | Context | Max output | Price (in / out per MTok) |
|---|---|---|---|---|
| Claude Fable 5 | `claude-fable-5` | 1M | 128K | $10 / $50 |
| Claude Mythos 5 | `claude-mythos-5` | 1M | 128K | $10 / $50 |
| Claude Opus 5 | `claude-opus-5` | 1M | 128K | $5 / $25 |
| Claude Sonnet 5 | `claude-sonnet-5` | 1M | 128K | $3 / $15 (intro $2 / $10 through 2026-08-31) |
| Claude Haiku 4.5 | `claude-haiku-4-5-20251001` | 200K | 64K | $1 / $5 |

*Source: [Claude models overview](https://platform.claude.com/docs/en/about-claude/models/overview), fetched 2026-07-31.*

Four details here are the ones people get wrong:

**There is no Haiku 5.** The "Claude 5 family" is three tiers — Fable, Opus, Sonnet — sitting above a 4.5-generation Haiku. Claude Fable 5 became generally available on 2026-06-09; Claude Mythos 5 shares its specs and pricing but is invitation-only through Anthropic's Project Glasswing and has no self-serve signup, so treat it as unavailable unless you're told otherwise.

**Extended thinking is gone from the current tier.** The docs list `thinking.type: "enabled"` — the old fixed `budget_tokens` mode — as **not supported** on Fable 5, Opus 5, and Sonnet 5. Only Haiku 4.5 still takes it. The replacement is *adaptive thinking* (`thinking: {type: "adaptive"}`, always on for Fable 5) plus an `output_config.effort` level. Sending `budget_tokens` to a current Opus- or Sonnet-tier model returns a 400, per the [migration guide](https://platform.claude.com/docs/en/about-claude/models/migration-guide). If you describe "setting a thinking budget" as current practice on Claude, you are describing an API that errors.

**`effort` defaults to `high`.** On Opus 5 and Sonnet 5, the Claude API and Claude Code default `effort` to `high` unless you set it explicitly. That is a cost decision made for you. Knowing you can step down to `medium` or `low` is a real, checkable cost lever — see section 5.4.

**Sampling parameters are deprecated too.** Per the [model deprecations page](https://platform.claude.com/docs/en/about-claude/model-deprecations), `temperature`, `top_p`, and `top_k` are deprecated on Claude Opus 4.7 and later, and **return a 400 when set to a non-default value**. Anthropic's stated replacement is prompting. If your instinct for "make it more deterministic" is still `temperature=0`, that instinct now throws on the current tier.

**Dateless model IDs are still pinned snapshots.** From the 4.6 generation on, IDs like `claude-opus-5` have no date suffix but are *not* evergreen pointers — they pin to a specific release. Do not append a date suffix you half-remember; it will 404. That same page carries tentative retirement dates for every active model (Opus 5 no sooner than 2027-07-24, Fable 5 no sooner than 2027-06-09) and confirms `claude-opus-4-1-20250805` retires **2026-08-05** — five days after this chapter's verification date.

### 1.2 OpenAI — the GPT-5.6 family

| Model | API ID | Context | Max output | Price (in / out per MTok) |
|---|---|---|---|---|
| GPT-5.6 Sol | `gpt-5.6-sol` | 1,050,000 | 128K | $5 / $30 (cached input $0.50) |
| GPT-5.6 Terra | `gpt-5.6-terra` | 1,050,000 | 128K | $2 / $12 |
| GPT-5.6 Luna | `gpt-5.6-luna` | 1,050,000 | 128K | $0.20 / $1.20 |

*Source: [OpenAI models list](https://developers.openai.com/api/docs/models) and the [GPT-5.6 Sol model page](https://developers.openai.com/api/docs/models/gpt-5.6-sol), fetched 2026-07-31. Knowledge cutoff on all three is 2026-02-16. The bare `gpt-5.6` alias routes to Sol.*

The naming shifted from numeric size tiers to names (Sol / Terra / Luna) at the 5.6 generation. All three carry the same 1.05M context and 128K output ceiling, so the tiers differ on capability and price, not on limits — a change from earlier generations where the cheap tier also had a smaller window. GPT-5.5 (released April 2026, $5 / $30, 1M context) is not marked deprecated but is no longer what the docs present as frontier.

Two things I could not confirm from a primary source and am flagging rather than asserting: the exact GPT-5.6 launch date (secondary reporting says 2026-07-09; OpenAI's own announcement page returned HTTP 403 to me), and the precise set of `reasoning.effort` level names on 5.6 — the official model page confirms reasoning-token support but does not enumerate levels. Check the API reference before quoting either.

### 1.3 Google — Gemini 3.x

| Model | API ID | Context (in / out) | Price (in / out per MTok) |
|---|---|---|---|
| Gemini 3.1 Pro | `gemini-3.1-pro-preview` | 1M / 64K | $2 / $12 under 200K; $4 / $18 above |
| Gemini 3 Flash | `gemini-3-flash-preview` | 1M / 64K | — |
| Gemini 3.1 Flash-Lite | `gemini-3.1-flash-lite` | 1M / 64K | $0.25 / $1.50 |

*Source: [Gemini 3 developer guide](https://ai.google.dev/gemini-api/docs/gemini-3), fetched 2026-07-31.*

Note the `-preview` suffix on the flagship. As of this date Google's most capable Gemini is still shipping under a preview model ID, which means the ID itself is expected to change. This is the single most likely fact in section 1 to be stale first.

Gemini's reasoning control is `thinking_level` (`minimal` / `low` / `medium` / `high`), defaulting to `high` on Pro and Flash and `minimal` on Flash-Lite. The older `thinking_budget` parameter still works but the docs explicitly recommend migrating off it — the same direction Anthropic took. **All three major vendors replaced numeric thinking budgets with named effort levels.** That convergence is worth being able to state; it's a better interview answer than any individual parameter name.

A useful skepticism exercise: several widely-cited aggregator pages claim Gemini 3.1 Pro has a **2M** context window. Google's own developer documentation says 1M. When a secondary source and a primary source disagree, the primary source wins and the disagreement itself is a signal about how much of the "current landscape" content online is generated rather than checked.

### 1.4 The open-weight tier

This is the part of section 1 I am least able to verify, and I'd rather say so than fabricate precision. The durable structural points:

- The tier is real and crowded: Meta's Llama, Alibaba's Qwen, DeepSeek, Mistral, Google's Gemma, OpenAI's `gpt-oss` line, Microsoft Phi, NVIDIA Nemotron, Ai2 OLMo.
- **License, not benchmark score, is usually the deciding factor.** Qwen's flagship open weights ship under Apache 2.0; Llama ships under Meta's own community license with usage conditions. For a company with a legal review process, that difference decides the evaluation before any benchmark is run.
- "Open weights" and "open source" are not the same claim, and the gap is a legitimate interview question. Weights released without training data, training code, or an OSI-approved license are open-weight, not open-source.
- Several vendors now ship their *best* model API-only while publishing weights for a step below it. Assume the flagship you read about may not have downloadable weights until you've seen the model card.

Specific mid-2026 open-weight release claims that circulate widely — a DeepSeek V4 preview with 1M context, a Qwen 3.7 Max that is API-only — appear only in secondary aggregator write-ups in my research. I could not confirm them against a model card or vendor announcement, so I am not asserting them. Check Hugging Face model cards directly.

---

## 2. Framework consolidation — who won what

The 2023–2024 framework land-grab is over. Every serious contender has reached a stable major version with an actual support policy, and two of the best-known 2024 names are no longer where new work should go.

### 2.1 The current state

**LangChain / LangGraph.** Both are at 1.x and both are designated LTS. The [release policy](https://docs.langchain.com/oss/python/release-policy) commits to breaking changes only in major releases, keeps 1.0 ACTIVE until 2.0 ships, and then holds it in MAINTENANCE for at least a year afterward. LangGraph major releases are spaced at least 6–12 months apart. **LangChain 0.3 is in MAINTENANCE through December 2026** — that is a hard date on the legacy line. PyPI shows [LangGraph at **1.2.10**, released 2026-07-28](https://pypi.org/project/langgraph/). LangChain's PyPI page did not render when I fetched it; a third-party tracker put it at 1.3.11 (June 2026), so treat that specific number as approximate and the 1.x major as solid.

**Microsoft Agent Framework.** MAF 1.0 reached GA on **2026-04-03** per [Microsoft's own announcement](https://devblogs.microsoft.com/agent-framework/microsoft-agent-framework-version-1-0/). (Several secondary sources say April 2; the vendor post says April 3. Use the vendor date.) Microsoft's [framework overview](https://learn.microsoft.com/en-us/agent-framework/overview/), last updated 2026-07-08, describes MAF as "the direct successor" to both Semantic Kernel and AutoGen, "created by the same teams," and publishes migration guides from each. It ships three capability layers — **Agents** (single agents with tools and MCP servers), **Harness** (an opinionated batteries-included agent for long multi-step tasks, with planning, context compaction, memory, and tool approval), and **Workflows** (graph-based orchestration with type-safe routing, checkpointing, and human-in-the-loop). .NET and Python are the mature targets; **Go is explicitly public preview** with declarative agents, RAG, CodeAct, and functional workflows not yet available. MCP is supported; A2A support was announced as "coming soon" at GA.

On AutoGen and Semantic Kernel, be precise about what Microsoft actually publishes. The Learn overview states that both "pioneered the concepts of AI agents and multi-agent orchestration," that Agent Framework "is the direct successor, created by the same teams," and that it "is the next generation of both Semantic Kernel and AutoGen" — and it ships a migration guide from each. Press coverage goes further and describes both as being in maintenance mode with no new feature investment; that characterization is widely repeated but I could not source it to a Microsoft page. **You don't need the stronger claim.** "Microsoft publishes migration guides off both and calls MAF their direct successor" is verifiable, sufficient to justify not starting new work on either, and won't get you contradicted by someone who has read the docs.

**Google ADK.** ADK reached **2.0** — Python on 2026-05-19, Go on 2026-06-30, per [adk.dev/2.0](https://adk.dev/2.0/). The 2.0 change is architectural, not cosmetic: ADK moved from a hierarchical agent executor to a **graph-based execution engine** where agents, tools, and functions are nodes in a workflow graph. The Event schema gained `node_info` and `output` fields, and exception handling — retries and human-in-the-loop pausing — is now framework-managed rather than hand-rolled. **TypeScript, Java, and Kotlin remain on the 1.x line.** If your team is on one of those, "just use ADK 2.0" is not available to you, and that is exactly the kind of constraint that separates a real answer from a repeated headline.

**CrewAI.** Still the fastest path from idea to a running multi-agent prototype, and its own [documentation](https://docs.crewai.com/en/introduction) is now explicit about the production story: **Flows are the structural backbone** (state persistence across steps and executions, event-driven execution, control flow) and **Crews are the intelligence layer** (role-playing agents, autonomous collaboration, delegation). The docs say plainly: "For any production-ready application, start with a Flow." CrewAI's own documentation surfaces no version number, but PyPI does: [crewai **1.15.9**, released 2026-07-30](https://pypi.org/project/crewai/). Note the 1.x major — a lot of CrewAI writing still describes it as a pre-1.0 prototyping tool, which it stopped being some time ago.

**AWS Strands Agents** has become a fourth default in the code-first tier, particularly for teams already on Bedrock, with a 1.0 release reported in May 2026. I could not verify that date at an AWS primary source, so treat the version claim as unconfirmed; its role as a first-class deployment target on AgentCore *is* documented (section 4.1).

### 2.2 The actionable version: what not to start on today

This is the question that actually gets asked. Each answer has a specific justification, not a vibe.

| Don't start new production work on | Because | Go here instead |
|---|---|---|
| AutoGen | Superseded by MAF, no new feature investment | Microsoft Agent Framework 1.0 |
| Semantic Kernel | Same — MAF is the merged successor | Microsoft Agent Framework 1.0 |
| Bedrock Agents Classic | **Closed to new AWS accounts as of 2026-07-30**; model catalog frozen | AgentCore harness (section 4.1) |
| LangChain 0.x | 0.3 in MAINTENANCE through December 2026 | LangChain 1.x / LangGraph 1.x |
| ADK 1.x for new graph-shaped work | 2.0 is the graph engine; 1.x is the old hierarchical executor | ADK 2.x — *if* you're on Python or Go |
| MCP servers on HTTP+SSE transport | Deprecated under the new lifecycle policy | Streamable HTTP (section 3.1) |
| Claude `budget_tokens` / `thinking.type: "enabled"` | Returns 400 on current Opus/Sonnet-tier models | Adaptive thinking + `effort` |
| Claude `temperature` / `top_p` / `top_k` | Deprecated on Opus 4.7 and later; a **non-default value returns 400** | Prompting, not sampling knobs |

The Bedrock Agents Classic row is the hardest gate on the list: it isn't advice, it's an API error. Accounts with no Bedrock Agents activity in the prior 12 months now receive `AccessDeniedException` (HTTP 403) on `CreateAgent` and `InvokeInlineAgent`, and AWS states there is no exception process.

```mermaid
flowchart TD
    Q{"Starting a new production agent today?"} --> MS{"Committed to the Microsoft stack?"}
    MS -->|yes| MAF["Microsoft Agent Framework 1.0<br/>not AutoGen, not Semantic Kernel"]
    MS -->|no| AWS{"Committed to AWS?"}
    AWS -->|yes| AC["Bedrock AgentCore harness or code-defined agent<br/>not Bedrock Agents Classic"]
    AWS -->|no| GC{"Committed to Google Cloud?"}
    GC -->|yes| ADK2["Google ADK 2.x on Gemini Enterprise Agent Platform<br/>Python or Go only; TS, Java, Kotlin still 1.x"]
    GC -->|no| PORT{"Need durable state, replay, and HITL gates?"}
    PORT -->|yes| LGG["LangGraph 1.x<br/>not LangChain 0.x"]
    PORT -->|no| CRW["CrewAI Flows wrapping Crews"]
```

---

## 3. Protocols

### 3.1 MCP — the stateless rewrite is the story

The current specification revision is **`2026-07-28`**, released 2026-07-28, superseding `2025-11-25`. It is the largest break in MCP's history, and the change list is not incremental polish — it is a different protocol shape.

From the official [changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog):

- **Protocol-level sessions are gone.** The `Mcp-Session-Id` header is removed from the Streamable HTTP transport. Servers needing cross-call state use explicit, server-minted handles passed as ordinary tool arguments.
- **The handshake is gone.** `initialize` / `notifications/initialized` are removed. Every request now carries its protocol version and client capabilities in `_meta`. A new `server/discover` RPC — which servers **MUST** implement — advertises supported versions, capabilities, and identity.
- **Server-initiated requests are replaced by Multi Round-Trip Requests (MRTR).** Instead of the server calling back to the client mid-request (`roots/list`, `sampling/createMessage`, `elicitation/create`), the server returns an `InputRequiredResult` with `resultType: "input_required"` and an `inputRequests` field; the client retries the original request carrying `inputResponses`. Every result now has a required `resultType` field.
- **Roots, Sampling, and Logging are deprecated**, along with the HTTP+SSE transport and OAuth 2.0 Dynamic Client Registration (RFC 7591, superseded by Client ID Metadata Documents).
- **SSE stream resumability is removed** — no more `Last-Event-ID`. A broken response stream loses the in-flight request and the client must re-issue it with a new request ID.
- List results now carry required `ttlMs` and `cacheScope` fields (a `CacheableResult` interface), and `Mcp-Method` / `Mcp-Name` headers are required on Streamable HTTP POSTs so gateways can route and authorize without parsing JSON bodies.
- A formal **feature lifecycle** now defines Active / Deprecated / Removed states with a **minimum twelve-month deprecation window**.

The engineering translation: MCP stopped being a bidirectional stateful session protocol and became a request/response stateless one, so requests can land on any server instance behind a load balancer. That was the point. If your mental model of MCP is "connect, handshake, hold a session open," that model is now three days out of date as of this chapter's verification date — and it will still be what most tutorials, courses, and blog posts describe for months.

### 3.2 What's real, and what's a press release

Chapter `docs/04-model-context-protocol-mcp.md` covers MCP mechanics. What matters here is calibrating how much of the surrounding protocol enthusiasm is load-bearing.

**MCP: real, with checkable numbers.** Anthropic donated MCP to the **Agentic AI Foundation (AAIF)**, a Linux Foundation directed fund announced [2025-12-09](https://www.linuxfoundation.org/press/linux-foundation-announces-the-formation-of-the-agentic-ai-foundation), alongside Block's `goose` and OpenAI's AGENTS.md as the other founding projects. Platinum members: AWS, Anthropic, Block, Bloomberg, Cloudflare, Google, Microsoft, OpenAI. The announcement cited **more than 10,000 published MCP servers** and first-class client support across Claude, ChatGPT, Cursor, Gemini, Microsoft Copilot, and VS Code. Those are countable, falsifiable adoption facts, and multi-vendor governance is the reason the stateless rewrite could land at all — a single-vendor protocol rarely gets to make a break that large.

**A2A: real but softer.** The Agent2Agent protocol, created by Google and hosted by the Linux Foundation since June 2025, reached **spec v1.0** and its [one-year press release](https://www.linuxfoundation.org/press/a2a-protocol-surpasses-150-organizations-lands-in-major-cloud-platforms-and-sees-enterprise-production-use-in-first-year) (2026-04-09) claims 150+ supporting organizations, 22,000+ GitHub stars, and integration across Google Cloud, Azure, and AWS. Read that carefully: **"supporting organizations" is a logo count, not a deployment count.** The release names industries (supply chain, financial services, insurance, IT operations) but no specific production systems. What *is* concretely verifiable is that A2A shows up in shipping vendor surfaces — Microsoft Foundry Agent Service exposes agents as A2A endpoints with discoverable agent cards (public preview, section 4.2), and MAF lists A2A among its interop targets. That is meaningful, and it is a smaller claim than "the industry has standardized on A2A."

**AGENTS.md: real, but it's a convention, not a protocol.** A single Markdown file at a repo root telling coding agents the build command, test command, style rules, and no-touch boundaries. AAIF cited **60,000+ open-source projects** using it at the December 2025 announcement, and it's read natively by a long list of tools. It has genuine adoption and zero runtime semantics — no wire format, no negotiation, no versioning. It's a filename everyone agreed on. Saying so accurately is a better answer than inflating it into a standard.

**The skeptical frame worth carrying into an interview:** MCP solves agent-to-tool, and has the download counts to prove people use it. A2A solves agent-to-agent, has strong institutional backing, and thinner evidence of production load. AGENTS.md solves agent-to-repo-context and is a naming convention. Three different problems, three very different maturity levels, routinely flattened into one "the agent protocol stack has standardized" claim that is not yet true.

---

## 4. Managed agent platforms

All three hyperscalers now sell a managed agent platform, and all three renamed something in the last twelve months. Learn the *shape*; the SKU names will move again.

### 4.1 AWS — Amazon Bedrock AgentCore

AgentCore reached GA in October 2025 and has been shipping components since. Two 2026 dates matter:

**2026-06-17: the AgentCore harness went GA.** Per the [AWS announcement](https://aws.amazon.com/about-aws/whats-new/2026/06/amazon-bedrock-agentcore-harness-generally-available/), the harness is a config-based path — you declare the model, tools, skills, and instructions, and AgentCore supplies "the orchestration loop, executes tools, manages the context window, persists state across turns, recovers from failures, and isolates each session."

**2026-07-30: Bedrock Agents became Bedrock Agents Classic and closed to new customers.** The [maintenance-mode documentation](https://docs.aws.amazon.com/bedrock/latest/userguide/agents-classic-maintenance-mode.html) is unusually specific, and the specifics are what make this a good interview answer:

- Existing agents keep working. All APIs remain available to allowlisted accounts. Only `CreateAgent` and `InvokeInlineAgent` are restricted, and only for accounts with no Bedrock Agents activity in the prior 12 months.
- **The Bedrock Agents Classic model catalog is frozen as of 2026-07-30.** Models released after that date are available through AgentCore only. Bedrock itself — inference, Knowledge Bases, Guardrails — continues to get new models; the freeze is on the Classic orchestration layer.
- No migration deadline and no announced end-of-life. AWS's argument is capability drift, not a shutdown clock.
- Two migration paths: the **harness** (config-based, closest analog to Classic) or **code-defined agents** on AgentCore runtime, which explicitly supports Strands, LangChain, OpenAI Agents SDK, Claude Agent SDK, or custom code.
- AWS names the gaps honestly, which is worth knowing: stage-specific prompt overrides (pre-processing, KB response generation, post-processing) are **not** directly replicated, and routing-mode multi-agent is "not straightforward today" — the supervisor pattern works via agent-as-tool, full multi-agent collaboration needs custom framework code.

AgentCore Evaluations and AgentCore Policy both reached GA in March 2026 — note that evaluation is a first-class platform component, not an afterthought (section 5.3).

### 4.2 Microsoft — Foundry Agent Service

The naming has churned: Azure AI Studio → Azure AI Foundry → **Microsoft Foundry**, and there is now a separate "Foundry (classic)" documentation set, which is a reliable signal that a v1 surface is being wound down. Get the current name right; interviewers at Microsoft shops notice.

From the [Build 2026 announcement](https://devblogs.microsoft.com/foundry/agent-service-build2026/) (published 2026-06-02):

- **Hosted agents** were stated as reaching GA "in the next 30 days" from that post, i.e. early July 2026, with tracing and evaluation following later in June. Secondary sources place GA in July 2026. I could not pin an exact GA date to a primary source — treat "GA as of July 2026" as the safe formulation.
- Every session runs in **its own sandbox** with dedicated compute, memory, and filesystem.
- It is **framework-agnostic**: agents built with Microsoft Agent Framework, the GitHub Copilot SDK, or LangGraph all deploy to it.
- Two protocols: the **Responses API** for OpenAI-compatible stateful interactions, and an **Invocations** protocol for schema-free pass-through.
- **Incoming A2A is in public preview** — any Foundry agent can be exposed as an A2A endpoint discoverable via its agent card. Outbound A2A calling was already available.
- **Evals are GA**, with built-in and custom evaluators and continuous monitoring on live traffic piped into Azure Monitor. **Agent Optimizer** (public preview) consumes production traces and evaluations, generates ranked candidate prompt and skill improvements, and validates each against your scenarios.
- Full VNet isolation with no public egress, covering model calls *and* tool calls including MCP servers.

### 4.3 Google — Gemini Enterprise Agent Platform

Google made the biggest naming move of the three. Announced [2026-04-23](https://cloud.google.com/blog/products/ai-machine-learning/introducing-gemini-enterprise-agent-platform) at Google Cloud Next '26: **Vertex AI was reorganized into the Gemini Enterprise Agent Platform.** Google's own wording is unambiguous about direction — "all Vertex AI services and roadmap evolutions will be delivered exclusively through the Agent Platform, rather than as a standalone service."

This followed an earlier rename: Agentspace, Google's enterprise agent product, became Gemini Enterprise in October 2025. So the employee-facing product and the developer platform converged under one brand from two directions.

What's inside: **ADK** (upgraded with the 2.0 graph engine), **Agent Studio** (low-code visual builder), **Agent Runtime** (re-engineered for production, sub-second cold starts, multi-day workflows), plus **Agent Registry, Agent Gateway, Agent Identity, Memory Bank, and Agent Observability**.

### 4.4 The shape underneath the names

Read those three subsections side by side and the same component list appears in all of them:

| Concern | AWS | Microsoft | Google |
|---|---|---|---|
| Declarative agent definition | AgentCore harness | Foundry Agent Service | Agent Studio |
| Managed runtime | AgentCore runtime | Hosted agents (per-session sandbox) | Agent Runtime |
| Tool/API front door | AgentCore Gateway | MCP + tool integration | Agent Gateway |
| Identity | AgentCore identity | Entra-backed | Agent Identity |
| Memory | AgentCore Memory | Agent session state | Memory Bank |
| Observability | End-to-end tracing | Tracing → Azure Monitor | Agent Observability |
| Evaluation | AgentCore Evaluations (GA) | Evals (GA) + Agent Optimizer | Platform "optimize" pillar |

Three vendors, independently, shipped: config-defined agent + managed sandboxed runtime + tool gateway + agent identity + memory service + tracing + evals. That convergence is the real finding, and it is more durable than any product name in the table. It is also the best answer to "where is this going" — the industry has decided what a production agent platform is made of, and is now competing on execution rather than shape.

```mermaid
flowchart TB
    subgraph ModelTier["Model tier — reprice every quarter"]
        A["Anthropic — Fable 5, Opus 5, Sonnet 5, Haiku 4.5"]
        O["OpenAI — GPT-5.6 Sol, Terra, Luna"]
        G["Google — Gemini 3.1 Pro, 3 Flash, 3.1 Flash-Lite"]
        W["Open weight — Llama, Qwen, DeepSeek, Mistral, gpt-oss"]
    end
    subgraph FrameworkTier["Framework tier — consolidated at 1.x and 2.x"]
        LG["LangChain 1.x and LangGraph 1.x"]
        MAF["Microsoft Agent Framework 1.0"]
        ADK["Google ADK 2.x"]
        CR["CrewAI — Flows wrapping Crews"]
        ST["AWS Strands Agents"]
    end
    subgraph ProtocolTier["Protocol tier — Linux Foundation governed"]
        MCP["MCP 2026-07-28 — stateless, agent to tool"]
        A2A["A2A 1.0 — agent to agent"]
        AG["AGENTS.md — repo convention"]
    end
    subgraph PlatformTier["Managed platform tier — renames often"]
        BAC["AWS Bedrock AgentCore"]
        FAS["Microsoft Foundry Agent Service"]
        GEAP["Google Gemini Enterprise Agent Platform"]
    end
    ModelTier --> FrameworkTier
    FrameworkTier --> PlatformTier
    ProtocolTier -.- FrameworkTier
    ProtocolTier -.- PlatformTier
```

---

## 5. Where the practice is moving

Four shifts, each grounded in something you can check rather than something that sounds true.

### 5.1 Agentic RAG over naive RAG — with the important caveat attached

The industry moved from "retrieve once, stuff the context, generate" to agents that decide *whether* to retrieve, reformulate queries, retrieve again, and check their own draft. Chapter `docs/05-llm-application-development.md` covers the mechanics.

The caveat is the part worth carrying into an interview, because it's what separates someone who read a blog post from someone who has shipped one: **the loop is not what makes agentic RAG better — the verification gate is.** An agent that calls a weak retriever four times and stitches the chunks together can hallucinate *more* than classic RAG, because it has more chances to drift and more conflicting context to confuse the generator. What reliably wins is an agentic pipeline with a faithfulness check on the draft and a re-retrieve-on-failure loop, so every claim has a backing chunk before it ships. The most expensive common mistake is reaching for agentic orchestration before the underlying retrieval is sound; an agent looping over a bad retriever just spends more money to be wrong more elaborately.

That framing comes from practitioner write-ups rather than a peer-reviewed source, and the quantitative claims that circulate alongside it (e.g. "62% hallucination reduction across 47 production deployments") trace back to secondary summaries I could not verify at primary source. Use the qualitative argument, which is sound and testable in your own system; don't quote the numbers.

### 5.2 Long-horizon and computer-use agents — where the benchmark story just broke

This is the single most useful concrete fact in this section, because it inverts a headline most people are still repeating.

Computer-use agents were widely reported as going from ~12% on the original OSWorld benchmark in April 2024 to ~85% by June 2026 — a saturation story. Then [OSWorld 2.0](https://arxiv.org/abs/2606.29537) (arXiv 2606.29537, submitted 2026-06-28, revised 2026-07-13) rebuilt the benchmark around **108 long-horizon workflows**, each a realistic end-to-end task taking a human a **median of about 1.6 hours** and requiring an average of **~318 tool calls**.

On that benchmark, the strongest frontier setting — **Claude Opus 4.8 with maximum thinking and batched tool calls — reaches 20.6% binary completion** (54.8% partial credit) at 500 steps. GPT-5.5 was more token-efficient but plateaued near 13%.

Eighty-five percent on the saturated short-horizon benchmark; twenty percent on the realistic long-horizon one. If someone tells you computer-use agents are solved, this is the number to reach for. The related finding from the reliability literature is equally useful: single-run, averaged, and best-of-N scores all hide *per-task repeatability* — an agent that succeeds once may fail the identical task on the next run, which is the property that actually determines whether you can put it in production.

### 5.3 Evals as a release gate, not a research activity

The evidence here is that all three hyperscalers now sell evaluation as a platform component, which is a stronger signal than any think-piece:

- **AgentCore Evaluations** reached GA in March 2026, with continuous evaluation of production traffic.
- **Foundry Agent Service evals are GA**, with built-in and custom evaluators and continuous monitoring on live traffic piped into Azure Monitor — plus Agent Optimizer, which consumes production traces *and* evaluations to generate ranked prompt and skill improvements validated against your scenarios.
- Google ADK has shipped a bundled evaluation framework since 1.x, and "optimize" is one of the four named pillars of the Gemini Enterprise Agent Platform.

The shape being standardized: offline eval suite gates the release; online eval runs continuously against production traffic; traces feed back into improvement. That is a CI/CD pipeline with an LLM-judge stage, which is why chapters `docs/07-software-engineering-practices-for-ai.md` and `docs/05-llm-application-development.md` matter more to your employability than any framework tutorial. "How do you know your agent got better?" is a question you should be able to answer with a pipeline, not an anecdote.

### 5.4 Cost and latency engineering as a first-class discipline

The vendors have made this a first-class discipline by putting the levers directly in the API surface. Every one of these is verifiable on a pricing or reference page:

- **Cached input is roughly an order of magnitude cheaper than fresh input.** GPT-5.6 Sol lists $5.00/MTok input and **$0.50/MTok cached input** — 10×. Prompt-prefix stability is now a design constraint on how you build system prompts and tool lists, not a micro-optimization.
- **Effort has a default, and the default is expensive.** Claude's `effort` defaults to `high` on Opus 5 and Sonnet 5. Gemini's `thinking_level` defaults to `high` on Pro and Flash. Stepping down a level on routes that don't need depth is the cheapest cost win available, and nobody does it by accident.
- **Long context is tiered.** Gemini 3.1 Pro is $2/$12 under 200K tokens and $4/$18 above — double, on the whole request. A prompt that quietly grows past a threshold doubles its own bill.
- **Tier routing is real, not theoretical.** Every vendor now ships several price points on comparable context limits: $10/$50 → $5/$25 → $3/$15 → $1/$5 at Anthropic, $5/$30 → $2/$12 → $0.20/$1.20 at OpenAI. That is a 10× spread from top to bottom tier at Anthropic and 25× at OpenAI, which makes "which model handles this step" an architecture decision with a spreadsheet attached.
- The structural cost problem in agent loops is that **output is tiny and input is enormous** — every tool call re-sends the system prompt, tool schemas, and full history. That's why caching, context compaction, and context editing became platform features (MAF's Harness ships compaction; AgentCore manages the context window for you) rather than things you write yourself.

Being able to talk about an agent's cost per completed task, and which of these levers you'd pull first, is now an expected senior-level answer.

---

## 6. Hiring signal

### 6.1 What the data says

The clearest quantitative signal is from Lightcast's contribution to the [2026 Stanford AI Index](https://lightcast.io/resources/blog/stanford-ai-2026): **agentic AI skills went from 0.06% of US job postings in 2024 to 0.23% in 2025 — a more than 280% increase in a single year, across roughly 90,000 US postings.** Lightcast added Agentic AI as a new AI skill cluster for the 2026 index, bringing tracked clusters to 10 and monitored AI skills past 300.

The report's framing of the shift is the useful part: emphasis moved "from interacting with AI to deploying it — building systems that can take actions, coordinate tasks, and operate inside real workflows," with deployment-oriented capabilities (AWS, scalability, workflow management) among the fastest-growing skills. Postings increasingly ask for building and managing *systems at scale* rather than model-level novelty.

One correction worth making, since it demonstrates this chapter's own method: a widely circulated statistic claims US postings mentioning "agentic systems" jumped from 151 in 2024 to over 16,500 in 2025. That figure does not appear in the Lightcast/AI Index material I checked, which reports the percentage-share and ~90,000 figures above. Don't repeat the 151→16,500 number without finding it at source.

### 6.2 What postings ask for, mapped to this handbook

Synthesizing across current agentic-AI job descriptions, the recurring asks and where they live here:

| What postings ask for | Chapter |
|---|---|
| Agent loops, planning, memory, uncertainty, supervisor and worker topologies, and knowing when *not* to use an agent | `docs/01-core-ai-agentic-concepts.md` |
| Framework fluency — LangGraph, CrewAI, ADK, Agent Framework — and defending the choice | `docs/02-agentic-frameworks.md` |
| Embeddings, model selection and serving, fine-tuning vs prompting | `docs/03-ml-frameworks-and-libraries.md` |
| MCP integration: writing servers, consuming them, transports, auth | `docs/04-model-context-protocol-mcp.md` |
| RAG (increasingly agentic RAG), prompt and context engineering, eval design, tracing | `docs/05-llm-application-development.md` |
| Tool schema design, streaming, versioning agent-facing APIs | `docs/06-api-design-for-ai-services.md` |
| Testing non-deterministic systems, CI gates, observability, staged rollout | `docs/07-software-engineering-practices-for-ai.md` |
| Vector stores, memory architecture, multi-tenancy, cost and latency architecture | `docs/08-system-and-data-architecture-patterns.md` |
| Currency itself — "what changed recently and what would you not build on" | this chapter |

Two skills show up in senior postings that don't map to a single chapter and are worth naming explicitly: **eval design** (chapters 05 and 07 together) and **goal decomposition / orchestration design**, which sits at the engineering-product boundary — deciding what the agent's unit of work *is*, not just how to run it.

### 6.3 The interview move this chapter enables

Most candidates can name frameworks. Far fewer can answer: *"What in this space changed in the last quarter, and what would you refuse to build on because of it?"* That question rewards exactly the material above — MCP's stateless rewrite, the Bedrock Agents Classic gate, the AutoGen and Semantic Kernel succession, the removal of `budget_tokens` — and it is very hard to fake. It also rewards the honesty of saying "I'd have to re-check that, here's where I'd look," which is why the next section exists.

---

## Sources & further reading

- [Claude models overview — Anthropic](https://platform.claude.com/docs/en/about-claude/models/overview) — authoritative table of current Claude model IDs, context limits, pricing, and thinking-mode support.
- [Claude model migration guide — Anthropic](https://platform.claude.com/docs/en/about-claude/models/migration-guide) — per-model breaking changes, including the removal of `budget_tokens` and sampling parameters.
- [Claude model deprecations — Anthropic](https://platform.claude.com/docs/en/about-claude/model-deprecations) — lifecycle states, per-model retirement dates, and the deprecated-API-parameter table; the single best page for "is this still safe to build on."
- [OpenAI models list](https://developers.openai.com/api/docs/models) — current OpenAI model IDs, context windows, and per-model pricing pages.
- [Gemini 3 developer guide — Google](https://ai.google.dev/gemini-api/docs/gemini-3) — current Gemini model IDs, context limits, and the `thinking_level` parameter that replaced `thinking_budget`.
- [MCP specification 2026-07-28 changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog) — the complete list of what the stateless rewrite changed, removed, and deprecated.
- [Linux Foundation announces the Agentic AI Foundation](https://www.linuxfoundation.org/press/linux-foundation-announces-the-formation-of-the-agentic-ai-foundation) — MCP, goose, and AGENTS.md donated to neutral governance; adoption figures cited at announcement.
- [A2A protocol surpasses 150 organizations — Linux Foundation](https://www.linuxfoundation.org/press/a2a-protocol-surpasses-150-organizations-lands-in-major-cloud-platforms-and-sees-enterprise-production-use-in-first-year) — the one-year A2A adoption claims, useful both as data and as an exercise in reading vendor adoption language.
- [Microsoft Agent Framework 1.0 — Microsoft DevBlogs](https://devblogs.microsoft.com/agent-framework/microsoft-agent-framework-version-1-0/) — the GA announcement and its date.
- [Microsoft Agent Framework overview — Microsoft Learn](https://learn.microsoft.com/en-us/agent-framework/overview/) — current capability model (Agents / Harness / Workflows) and per-language maturity.
- [LangChain and LangGraph release policy](https://docs.langchain.com/oss/python/release-policy) — LTS commitments, breaking-change policy, and the LangChain 0.3 maintenance end date.
- [Welcome to ADK 2.0 — Google](https://adk.dev/2.0/) — the graph-engine rewrite, per-language GA dates, and what changed from 1.x.
- [Amazon Bedrock Agents Classic maintenance mode — AWS](https://docs.aws.amazon.com/bedrock/latest/userguide/agents-classic-maintenance-mode.html) — the closure date, the model-catalog freeze, the allowlist rules, and an unusually candid capability-gap table.
- [Foundry Agent Service at Build 2026 — Microsoft DevBlogs](https://devblogs.microsoft.com/foundry/agent-service-build2026/) — hosted agents, per-session sandboxes, Responses API, incoming A2A, and GA-era eval tooling.
- [Introducing Gemini Enterprise Agent Platform — Google Cloud](https://cloud.google.com/blog/products/ai-machine-learning/introducing-gemini-enterprise-agent-platform) — the Vertex AI reorganization and the platform's component list.
- [OSWorld 2.0 — arXiv 2606.29537](https://arxiv.org/abs/2606.29537) — long-horizon computer-use benchmark; the 20.6% frontier result that contradicts the saturation narrative.
- [Four takeaways from the 2026 Stanford AI Index — Lightcast](https://lightcast.io/resources/blog/stanford-ai-2026) — agentic-AI skill growth in US job postings.

## Hands-on project idea

**Build a market-currency linter for your own résumé and portfolio.**

The point is to practise the verification discipline itself, not to build a product.

1. **Extract claims.** Write a script that reads your résumé, your GitHub project READMEs, and your interview prep notes, and uses an LLM with a structured-output schema to extract every claim of the form `{subject, claim_type, asserted_value}` where `claim_type` is one of `version`, `date`, `price`, `status`, `product_name`. ("I built agents with AutoGen" → `{AutoGen, status, in_use}`.)
2. **Verify each claim with tools, not memory.** Give the agent a web-search and a web-fetch tool and a hard rule in the system prompt: *never* answer a version or status question from parametric knowledge, always fetch. Have it return `{claim, verdict: current | stale | unverifiable, evidence_url, fetched_at}`. The `unverifiable` verdict is mandatory — an agent that never says "I couldn't confirm this" is the failure mode you're building this to catch.
3. **Add a faithfulness gate** (section 5.1). A second model call checks that each verdict's `evidence_url` content actually supports the verdict. Anything that fails the check gets flagged for human review rather than being reported. Measure how often the gate fires — that number is your hallucination rate, and it will surprise you.
4. **Make cost visible.** Run the whole thing at three effort levels and log tokens and dollars per claim verified. Then run it again with a stable, cached system prompt and compare (section 5.4). You should be able to state a cost-per-verified-claim and show which lever moved it most.
5. **Turn it into a release gate.** Run it in CI on a schedule against your portfolio repo. If any claim flips to `stale`, fail the job. This is section 5.3 applied to your own career.

What you'll actually learn: structured outputs, tool-use loops, the difference between an agent that verifies and one that confabulates confidently, and how much a verification step costs. That last number is the one hiring managers care about.

---

## How to re-verify this chapter

Work top to bottom. Each row names what to check, the primary URL to check it against, and what specifically to look for. Update the **Last verified** date at the top only after completing the whole list.

### Models (~10 minutes)

| Check | URL | Look for |
|---|---|---|
| Claude lineup, IDs, context, prices, thinking support | `https://platform.claude.com/docs/en/about-claude/models/overview` | New tiers; whether a Haiku 5 exists; whether Sonnet 5's introductory price expired (due 2026-08-31); whether `thinking.type: "enabled"` support changed; the `effort` default |
| Claude breaking changes | `https://platform.claude.com/docs/en/about-claude/models/migration-guide` | New "Migrating to X" section at the top = a new model shipped |
| Claude deprecations and retirements | `https://platform.claude.com/docs/en/about-claude/model-deprecations` | Newly retired IDs; Opus 4.1 retires 2026-08-05 |
| OpenAI lineup and per-model pricing | `https://developers.openai.com/api/docs/models` | Whether GPT-5.6 Sol/Terra/Luna are still the frontier tier; cached-input price; what the bare `gpt-5.6` alias routes to |
| Gemini lineup, context, thinking | `https://ai.google.dev/gemini-api/docs/gemini-3` | Whether the flagship still carries `-preview` in its ID; the 1M vs 2M context question; `thinking_level` vs `thinking_budget` |
| Open weights | Hugging Face model cards for `meta-llama`, `Qwen`, `deepseek-ai`, `mistralai`, `openai/gpt-oss` | Newest release per org **and its license** — the license is the fact that matters |

### Frameworks (~7 minutes)

| Check | URL | Look for |
|---|---|---|
| LangChain / LangGraph version and support policy | `https://docs.langchain.com/oss/python/release-policy` | Whether 2.0 shipped; whether LangChain 0.3's December 2026 maintenance end has passed |
| Actual published versions | `https://pypi.org/project/langchain/`, `https://pypi.org/project/langgraph/` | Current release numbers (this chapter's minor versions came from a third-party tracker) |
| Microsoft Agent Framework | `https://learn.microsoft.com/en-us/agent-framework/overview/` | The page's `ms.date`; whether Go left public preview; whether A2A moved from "coming soon" to shipped |
| Google ADK | `https://adk.dev/2.0/` | Whether TypeScript, Java, and Kotlin reached 2.0 |
| CrewAI | `https://docs.crewai.com/en/introduction` and `https://pypi.org/project/crewai/` | Whether the Flows-first production guidance still holds; the actual current version |
| AWS Strands | `https://github.com/strands-agents/sdk-python/releases` | Verify the 1.0 date this chapter left unconfirmed |

### Protocols (~5 minutes)

| Check | URL | Look for |
|---|---|---|
| Current MCP spec revision | `https://modelcontextprotocol.io/specification/` | A revision dated after 2026-07-28 |
| What changed | `https://modelcontextprotocol.io/specification/<revision>/changelog` | Anything moved from Deprecated to Removed under the 12-month lifecycle policy |
| MCP deprecated-features registry | `https://modelcontextprotocol.io/specification/<revision>/deprecated` | Whether Roots, Sampling, Logging, or HTTP+SSE have been removed yet |
| A2A spec version and adoption | `https://a2a-protocol.org/latest/` and `https://github.com/a2aproject/A2A/releases` | Version past 1.0; whether adoption claims moved from logo counts to deployment counts |
| AAIF project roster | `https://aaif.io/` | New projects donated; changes to MCP or AGENTS.md governance |

### Managed platforms (~5 minutes)

| Check | URL | Look for |
|---|---|---|
| Bedrock Agents Classic status | `https://docs.aws.amazon.com/bedrock/latest/userguide/agents-classic-maintenance-mode.html` | Whether an end-of-life date was announced (none as of this writing); whether the capability-gap table shrank |
| AgentCore releases | `https://aws.amazon.com/about-aws/whats-new/?awsf.whats-new-products=general-products%23bedrock` | New GA components; region expansions |
| Microsoft Foundry Agent Service | `https://learn.microsoft.com/en-us/azure/foundry/agents/overview` and `https://devblogs.microsoft.com/foundry/` | The current product name; whether incoming A2A left public preview; whether hosted-agent GA got a firm date. Note the doc root moved from `/azure/ai-foundry/` to `/azure/foundry/` — if it moves again, that itself is the news |
| Google Gemini Enterprise Agent Platform | `https://cloud.google.com/products/gemini-enterprise-agent-platform` | Whether "Vertex AI" survives anywhere as a product name; component renames |

### Practice and hiring (~5 minutes)

| Check | URL | Look for |
|---|---|---|
| Long-horizon computer-use SOTA | `https://arxiv.org/abs/2606.29537` and `https://github.com/xlang-ai/OSWorld-V2` | An updated leaderboard — the 20.6% figure is the one most likely to move, and its movement is the story |
| Job-market data | `https://hai.stanford.edu/ai-index` and `https://lightcast.io/resources/research/stanford-ai-index-2026` | The next annual index; whether the agentic-AI skill cluster share moved again |

### Rules for the refresh

1. **Primary sources only for versions, dates, prices, and status.** Vendor docs, vendor blogs, spec sites, arXiv, package registries. If a fact exists only on an aggregator or SEO blog, either drop it or mark it explicitly as unconfirmed — as this chapter does in sections 1.2, 1.4, 2.1, and 4.2.
2. **When a secondary source contradicts a primary source, the primary source wins,** and the contradiction is worth a sentence (see the Gemini 1M vs 2M context note).
3. **Update the `**Last verified:**` line** under the H1 to the date you finished, not the date you started.
4. **Re-check the Mermaid diagrams**, not just the prose. The "what not to start on" flow in section 2.2 goes stale the moment a framework changes status.
5. **Delete rather than hedge.** A claim you can no longer verify should come out of the chapter, not survive with a softening adverb.
