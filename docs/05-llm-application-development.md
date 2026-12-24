---
description: "Build LLM applications with Claude, GPT, Gemini and open-weight models: prompting, tool calls, context management, RAG and evaluation."
---

# LLM Application Development

## Overview

An Agentic AI Engineer spends most of their working day inside one narrow interface: a chat-style API that takes a list of messages and returns text, tool calls, or structured data. Everything that makes an "agent" feel intelligent — planning, tool use, memory, retrieval, self-correction — is built on top of that single primitive, repeated in a loop. This chapter covers how to work with that primitive across the four model families you will encounter on the job: Anthropic's Claude, OpenAI's GPT models, Google's Gemini, and self-hosted open-weight models (Llama and friends, served through Ollama or vLLM). You'll learn the prompting patterns that make an LLM behave like a reliable agent rather than a chatbot, how to manage the context window so cost and latency stay predictable, how retrieval-augmented generation (RAG) turns an LLM into a system that can answer from your data instead of its training data, how the major provider APIs differ in shape, and how to evaluate whether an agent's output can be trusted. This is the technical core of the role — everything else (API design, deployment, monitoring) exists to support this loop running safely in production.

## Prerequisites

These chapters stand on their own. Read the matching foundations doc only if the
topic below is unfamiliar — they are reference, not a gate.

- [Inside the Model](./foundations/F03-inside-the-model.md) — for tokens and the KV cache — the mechanism that makes prompt caching possible at all.
- [Embeddings & Vector Indexes](./foundations/F04-embeddings-and-vector-indexes.md) — for what happens inside the vector store this chapter treats as a black box.
- [Vector Databases](./11-vector-databases.md) — for choosing, designing, and operating that store, and for the hybrid-retrieval and reranking pipeline that decides which chunks this chapter's prompts ever see.
- [Document Ingestion & Index Freshness](./foundations/F05-document-ingestion-and-index-freshness.md) — for how documents get into that store, and how they go stale.

## What you'll be able to do after this chapter

- Write system prompts and tool/function-calling schemas that reliably steer agent behavior across Claude, GPT, and Gemini
- Force an LLM to return schema-valid structured output (JSON Schema / Pydantic-style) instead of parsing free text
- Explain context windows, and use prompt caching to cut latency and cost on repeated context
- Design and reason about a RAG pipeline: chunking, embedding, retrieval, reranking, and grounded generation
- Give an agent a retrieval tool it decides when to call, rather than always prepending retrieved context
- Compare the Anthropic Messages API, OpenAI API, Gemini API, and a self-hosted Llama server on request shape, tool calling, streaming, and statefulness
- Build an LLM-as-judge evaluation harness to catch hallucination and unfaithful RAG answers before they reach production

## Prompting patterns for agents

### System prompts: the agent's operating contract

An agent's system prompt is not "be helpful and friendly" — it is closer to a spec: role, available tools and when to use them, output format, and failure behavior. Treat it as versioned, tested code (see the versioning section in the companion API-design chapter), not a one-off string.

A production agent system prompt typically has four parts:

1. **Role and scope** — what the agent is and, just as importantly, what it must refuse or hand off.
2. **Tool-triggering guidance** — *when* to call each tool, not just what it does. Modern models (Claude Opus 4.7+, GPT-5.6, Gemini 3) follow instructions more literally than older models, so vague guidance like "use search if needed" under-triggers. Be explicit: *"Call `search_orders` whenever the user references an order by number or date — never guess order status from memory."*
3. **Output contract** — plain prose, or a structured schema (see below).
4. **Boundaries on autonomy** — what the agent may do without confirmation vs. what needs a human in the loop.

```python
SYSTEM_PROMPT = """You are a support-ticket triage agent for Acme Cloud.

Tools available:
- search_kb(query): search the knowledge base. Call this before answering
  any question about product behavior — never answer from memory alone.
- create_ticket(summary, priority): file an escalation. Only call this
  after you've searched the KB and found no matching resolution.

Output: a short diagnosis, then either a KB citation or a created ticket ID.
Never fabricate a KB article ID. If you are unsure, say so and escalate."""
```

### Tool use / function-calling schemas

Every major provider exposes the same underlying idea — give the model a JSON Schema describing a function, let the model decide whether and how to call it, execute it yourself, and feed the result back — but the wire format differs slightly.

Claude (Anthropic Messages API):

```python
tools = [{
    "name": "get_weather",
    "description": "Get the current weather for a given location.",
    "input_schema": {
        "type": "object",
        "properties": {
            "location": {"type": "string", "description": "City and state"}
        },
        "required": ["location"],
    },
}]

response = client.messages.create(
    model="claude-opus-5",
    max_tokens=1024,
    tools=tools,
    messages=[{"role": "user", "content": "What's the weather in Austin?"}],
)
# response.stop_reason == "tool_use" -> execute, then send a tool_result back
```

The agentic loop is always: model emits a `tool_use` / `function_call` block → your code executes it → you send the result back as part of the next turn → repeat until the model stops asking for tools. Every provider's SDK also ships a "tool runner" helper (Anthropic's `tool_runner`, OpenAI's `Agents SDK`, Google's automatic function calling) that drives this loop for you — reach for those before hand-writing the loop yourself.

Key cross-provider tool-use conventions:

| Concern | Claude | OpenAI | Gemini |
|---|---|---|---|
| Schema field | `input_schema` (JSON Schema) | `parameters` (JSON Schema) | `parameters` (OpenAPI subset) |
| Force a specific tool | `tool_choice: {type: "tool", name: ...}` | `tool_choice: {type: "function", ...}` | `tool_config.function_calling_config.mode: "ANY"` |
| Guaranteed schema conformance | `strict: true` on the tool | `strict: true` on the function | Structured output combined with function calling |
| Parallel tool calls | Multiple `tool_use` blocks in one turn | Multiple `tool_calls` in one message | Multiple `functionCall` parts |

### Structured output

Don't ask a model to "return JSON" in prose and hope — every major API now has a first-class structured-output mode that constrains decoding to match a schema, so the response is *guaranteed* parseable.

```python
# Anthropic: output_config.format constrains the whole response to a schema
response = client.messages.create(
    model="claude-opus-5",
    max_tokens=1024,
    output_config={
        "format": {
            "type": "json_schema",
            "schema": {
                "type": "object",
                "properties": {
                    "sentiment": {"type": "string", "enum": ["positive", "negative", "neutral"]},
                    "confidence": {"type": "number"},
                },
                "required": ["sentiment", "confidence"],
                "additionalProperties": False,
            },
        }
    },
    messages=[{"role": "user", "content": "Classify: 'This product changed my life.'"}],
)
```

OpenAI's Structured Outputs works the same way via `strict: true` on either a `response_format: {type: "json_schema", ...}` or a strict function definition — it guarantees schema adherence, not just valid JSON (the difference from the older "JSON mode"). Gemini exposes an equivalent `responseSchema` / `responseMimeType: "application/json"` on `generateContent`, and — as of Gemini 3 — structured output can be combined with built-in tools (Google Search grounding, URL context, code execution) in the same call, which is useful for agents that must both look something up and return a precise JSON shape.

::: tip Rule of thumb
Use structured output (schema-constrained decoding) for anything a downstream system parses; use tool calling for anything that triggers a side effect. They compose — an agent can be given a tool *and* asked to summarize in a fixed JSON shape at the end.
:::

```mermaid
sequenceDiagram
    participant U as User
    participant A as Agent (your code)
    participant M as LLM API
    participant T as Tool (e.g. DB, search)

    U->>A: "What's my order status?"
    A->>M: messages + tool schemas
    M-->>A: stop_reason=tool_use, call get_order(id)
    A->>T: execute get_order(id)
    T-->>A: order record
    A->>M: tool_result + prior messages
    M-->>A: final text answer
    A-->>U: "Your order ships tomorrow."
```

## Context management

### Context windows

Every request is stateless at the transport level — even "conversational" APIs like Claude and GPT resend history on every call (OpenAI's newer Responses API is the exception; see below). The context window is the hard ceiling on how much of that history, plus retrieved documents, plus tool schemas, plus the response, can fit in one call. Current-generation flagships (Claude Opus 5, GPT-5.6, Gemini 3.1 Pro) all support roughly 1M-token windows, but a large window is not free capacity to waste — larger contexts increase latency, cost, and the odds the model attends to the wrong part of a long conversation ("lost in the middle").

Practical context budget for an agent loop:

- **System prompt + tool schemas** — fixed cost, paid on every turn.
- **Retrieved / RAG context** — variable, should be the largest lever you tune.
- **Conversation history** — grows unboundedly in long sessions; needs active management (truncation, summarization, or provider-side compaction).
- **Reserved output budget** (`max_tokens`) — must leave headroom, especially when the model does extended thinking/reasoning before answering, since that reasoning also draws from the same output budget on several providers.

For long-running agent sessions, don't let history grow forever. Options, cheapest to most involved:

1. **Sliding window** — drop the oldest turns once you approach a token budget.
2. **Summarize-and-replace** — periodically ask the model (or a cheaper model) to summarize older turns into one condensed message.
3. **Provider-managed compaction** — Anthropic's Claude API can automatically summarize earlier context server-side once a session nears its trigger threshold; you just have to keep passing the returned compaction blocks back on subsequent turns instead of the raw text.

### Prompt caching

Prompt caching is the single highest-leverage cost/latency optimization for agentic systems, because agent loops resend the same large system prompt and tool definitions on every turn. Caching lets the provider skip re-processing a prefix it has already seen.

The mechanic is the same conceptually across providers: **it's a prefix match.** Any change anywhere in the cached prefix — a timestamp, a reordered key, a different tool list — invalidates everything after that point. So the practical rule is: put stable content (system prompt, tool schemas) first, and volatile content (the user's latest message, a timestamp) last.

```python
# Anthropic: mark the end of the stable prefix with cache_control
response = client.messages.create(
    model="claude-opus-5",
    max_tokens=1024,
    system=[{
        "type": "text",
        "text": LONG_SYSTEM_PROMPT,          # tool docs, style guide, few-shot examples
        "cache_control": {"type": "ephemeral"},  # cache this and everything before it
    }],
    messages=conversation_history,
)
# response.usage.cache_read_input_tokens > 0 confirms a hit
```

Cache reads cost roughly a tenth of normal input-token price; cache writes cost a modest premium over normal price (Claude's default breakpoint has a 5-minute TTL at no extra cost, or you can pin `cache_control: {type: "ephemeral", ttl: "1h"}` for a longer-lived cache at a higher write price — useful when turns are spaced further apart than 5 minutes). Gemini's equivalent is context caching (explicit `cachedContent` for large shared context, plus automatic *implicit* caching enabled by default on recent models — note the newer Interactions API currently supports only implicit caching, not explicit `cachedContent`), and OpenAI automatically caches and discounts repeated prompt prefixes over a length threshold with no code changes required — you get the discount, but you don't get explicit control over the breakpoint. When you self-host with vLLM, you get the same effect for free via its automatic prefix caching (KV-cache reuse across requests sharing a prefix) — one more reason production teams reach for vLLM over a naive from-scratch server.

::: warning Two mistakes that silently defeat caching
Interpolating `datetime.now()` or a request UUID into the system prompt moves "volatile" content to the front of the prefix, and serializing a tool list or JSON dict without stable, sorted key order produces a different prefix every request even though the *content* is unchanged. Either one turns every request into a cache miss with no error to tell you why.
:::

## Retrieval-augmented generation (RAG) as an agent capability

### Why RAG, and where it fits an agent

An LLM's weights are frozen at training time. RAG answers "how does this model know about *my* private data / today's data" by retrieving relevant text at request time and putting it in the context window before generation — the model reasons over supplied facts instead of (or in addition to) what it memorized.

The baseline pipeline:

```mermaid
flowchart LR
    Q[User query] --> E[Embed query]
    E --> R[Vector search<br/>+ optional BM25]
    R --> RR[Rerank top-k]
    RR --> C[Assemble context<br/>+ citations]
    C --> G[LLM generates<br/>grounded answer]
    G --> V{Faithfulness<br/>check}
    V -->|pass| OUT[Return answer]
    V -->|fail| RETRY[Re-retrieve or<br/>flag uncertain]
```

Key design decisions at each stage:

- **Chunking** — split source documents into overlapping windows (roughly 200–800 tokens) small enough to embed precisely but large enough to preserve local context.

::: warning
Chunk boundaries that split a table or a code block mid-way are a common, silent source of bad retrieval — the embedding for a half-table chunk matches almost nothing well, and the model receives an unreadable fragment even when retrieval "succeeds."
:::

- **Hybrid retrieval** — combine dense vector similarity (semantic match) with sparse lexical search like BM25 (exact keyword/entity match). Vector-only retrieval misses exact identifiers (order numbers, error codes); lexical-only misses paraphrase. Production systems in 2026 default to hybrid + a reranking pass over the merged candidate set, rather than vector search alone.
- **Reranking** — retrieve a wider candidate set (e.g. top 50) cheaply, then use a smaller cross-encoder or a fast LLM call to rerank down to the top 3–5 that actually go into the prompt. This step reliably improves answer quality more than tuning the embedding model.
- **Grounded generation** — instruct the model to answer *only* from supplied context and to say "I don't know" rather than fill gaps from parametric memory, and require citations (chunk IDs or source spans) so faithfulness can be checked mechanically.

### RAG as an agent tool, not a fixed pipeline

The pattern above is "naive RAG" — retrieval happens unconditionally before every generation. In an agentic system, retrieval is usually better modeled as **a tool the model decides to call**, the same as any other tool:

```python
tools = [{
    "name": "search_knowledge_base",
    "description": "Search internal documentation. Call this whenever the "
                    "user asks about product behavior, pricing, or policy — "
                    "never answer those topics from memory.",
    "input_schema": {
        "type": "object",
        "properties": {"query": {"type": "string"}},
        "required": ["query"],
    },
}]
```

This "agentic RAG" pattern lets the model decide *when* retrieval is worth the latency (a greeting doesn't need it), issue multiple retrieval calls for a multi-part question, reformulate the query if the first pass returns nothing useful, and mix retrieval with other tools (calling an API, running code) in the same reasoning loop. Newer server-side tools — Claude's web search/fetch tools, Gemini's Grounding with Google Search, OpenAI's built-in web search — are the hosted equivalent of this same pattern for public web content instead of a private index.

**Adaptive routing** is the current best practice for cost control: a lightweight classifier (or the model itself, cheaply) decides whether a query needs simple single-shot retrieval, multi-hop/iterative retrieval, or no retrieval at all — instead of always paying for the most expensive pipeline.

## Comparing the major model APIs

All four surfaces converge on the same core idea (messages in, text/tool-calls out) but differ in statefulness, request shape, and where you self-host.

| | Anthropic Messages API | OpenAI API | Gemini API | Self-hosted (Ollama / vLLM) |
|---|---|---|---|---|
| Core endpoint | `POST /v1/messages` | `POST /v1/responses` (current) or `/v1/chat/completions` (stable, stateless) | `POST .../models/{model}:generateContent` (stable) or the newer `POST /v1/interactions` (GA since mid-2026) | `POST /v1/chat/completions` (OpenAI-compatible) |
| Statefulness | Stateless — resend full history each call | Responses API is **stateful** server-side via `previous_response_id`; Chat Completions is stateless | `generateContent` is stateless; the Interactions API is **stateful** server-side via `previous_interaction_id`, the same shape as OpenAI's Responses API | Stateless — resend full history |
| Tool calling | `tools` + `tool_use` blocks | `tools` + `tool_calls`, plus hosted tools (web search, code interpreter) in Responses API | `tools` (function declarations) + built-in Search/URL-context/code-execution tools | Depends on server: vLLM supports OpenAI-style tool calling for tool-tuned models; Ollama has growing tool support |
| Structured output | `output_config.format` (JSON Schema) | Structured Outputs (`strict: true`) | `responseSchema` / `responseMimeType` | Model- and server-dependent; often via constrained decoding (e.g. `outlines`, vLLM's guided decoding) |
| Streaming | SSE, `stream: true` | SSE, `stream: true` | SSE via `streamGenerateContent` | SSE, OpenAI-compatible |
| Prompt caching | Explicit `cache_control` breakpoints, plus automatic caching | Automatic prefix caching (no code change) | Explicit `cachedContent` + automatic implicit caching | vLLM: automatic prefix/KV-cache reuse; Ollama: limited |
| Deployment | Anthropic-hosted only (+ Bedrock/Vertex/Foundry partners) | OpenAI-hosted (+ Azure) | Google-hosted (+ Vertex AI) | You run it — full control over data residency, no per-token vendor fee, hardware cost instead |

```mermaid
flowchart TB
    subgraph App["Your Agent Application"]
        L["Provider-agnostic<br/>agent loop / orchestrator"]
    end
    L -->|Messages API| A["Anthropic Claude<br/>(hosted)"]
    L -->|Responses / Chat Completions| O["OpenAI GPT<br/>(hosted)"]
    L -->|generateContent| G["Google Gemini<br/>(hosted)"]
    L -->|OpenAI-compatible /v1| V["vLLM or Ollama<br/>serving Llama / OSS weights<br/>(self-hosted)"]
    A --> R["Response: text / tool_use / structured JSON"]
    O --> R
    G --> R
    V --> R
```

**When to self-host (Llama via Ollama or vLLM):** data residency requirements that forbid sending prompts to a third party, extremely high steady-state volume where GPU amortization beats per-token pricing, or the need to fine-tune a model on proprietary data. Ollama is the right tool for local development and low-volume single-user serving — quick to install, `localhost:11434/v1` is an OpenAI-compatible drop-in — but it has no request batching and modest throughput. vLLM is the production-grade choice: continuous batching gives roughly an order of magnitude more throughput than naive serving, it exposes the same OpenAI-compatible `/v1/chat/completions` endpoint so client code doesn't change, and it supports guided/structured decoding and automatic prefix caching. A common architecture is Ollama on developer laptops and vLLM behind a load balancer in production, both speaking the identical OpenAI-shaped API so the application code never has to branch on which one it's talking to.

```python
# Same OpenAI-compatible client works against OpenAI, Ollama, or vLLM —
# only base_url and model name change.
from openai import OpenAI

client = OpenAI(base_url="http://localhost:8000/v1", api_key="not-needed")
response = client.chat.completions.create(
    model="meta-llama/Llama-3.1-8B-Instruct",
    messages=[{"role": "user", "content": "Summarize this ticket."}],
)
```

## Evaluating agentic LLM behavior

Shipping an agent without evaluation is shipping a system whose failure mode you've never measured. Three concerns matter most:

**Hallucination** — the model states something not supported by its input (either fabricated facts from parametric memory, or claims not actually present in retrieved context). Measured by sampling production traffic (or a held-out eval set), and scoring each response against ground truth or against the retrieved context.

**Faithfulness** (specific to RAG) — does the answer only use claims that are actually backed by the retrieved documents? This is different from *correctness*: an answer can be faithful to a wrong document (context problem) or unfaithful to a right document (generation problem) — you need to measure both independently. The standard decomposition (used by frameworks like RAGAS) is: **context precision/recall** (did retrieval find the right material) and **faithfulness/answer relevancy** (did generation use it correctly).

**LLM-as-judge** — since human review doesn't scale, use a second LLM call to score outputs against a rubric. This works surprisingly well (judge-vs-human agreement is often comparable to human-vs-human agreement) but has known failure modes: position bias (favoring whichever answer is shown first), verbosity bias (favoring longer answers), and self-preference (a model preferring its own outputs). Mitigations: randomize answer order, calibrate the judge's scores against a small human-labeled sample before trusting it as a release gate, and use a rubric with concrete, independently-gradeable criteria rather than a single vague "quality" score.

```python
JUDGE_PROMPT = """You are grading whether a RAG answer is faithful to its
source context. Score 1 if every claim in the ANSWER is directly supported
by CONTEXT; score 0 if any claim is unsupported or contradicted.

CONTEXT:
{context}

ANSWER:
{answer}

Respond with JSON: {{"faithful": 0 or 1, "unsupported_claims": [...]}}"""

judge_response = client.messages.create(
    model="claude-opus-5",   # a strong model, ideally different from the generator
    max_tokens=512,
    output_config={"format": {"type": "json_schema", "schema": FAITHFULNESS_SCHEMA}},
    messages=[{"role": "user", "content": JUDGE_PROMPT.format(context=ctx, answer=ans)}],
)
```

Practical evaluation stack for a production agent:

1. **Offline eval set** — a curated set of representative inputs with expected behavior (correct tool called, correct final answer, or an explicit "should refuse"), re-run on every prompt or model change — this is your regression test suite.
2. **LLM-as-judge as a gate, not just a report** — wire the judge into CI/CD so a faithfulness or task-success score below threshold blocks a prompt/model change from shipping, the same way a failing unit test blocks a merge.
3. **Production sampling + human review queue** — the judge handles volume; route low-confidence or judge-flagged traces to human review for the long tail the judge gets wrong.

## Sources & further reading

- [Tool use overview — Claude Docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview) — Anthropic's tool-use/function-calling model, client vs. server tools, and the agentic loop.
- [Prompt caching — Claude Docs](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) — cache_control breakpoints, TTLs, and cost/latency tradeoffs.
- [Function calling — OpenAI API](https://developers.openai.com/api/docs/guides/function-calling) — OpenAI's current function-calling guide covering the Responses API, strict mode, and parallel calls.
- [Structured model outputs — OpenAI API](https://developers.openai.com/api/docs/guides/structured-outputs) — how Structured Outputs differs from JSON mode and guarantees schema adherence.
- [Function calling with the Gemini API](https://ai.google.dev/gemini-api/docs/function-calling) — Gemini's function-declaration format and combining tools with structured output.
- [Context caching — Gemini API](https://ai.google.dev/gemini-api/docs/caching) — explicit and implicit caching for Gemini 3 and later models.
- [OpenAI compatibility — Ollama blog](https://ollama.com/blog/openai-compatibility) — running Llama and other open-weight models behind an OpenAI-compatible endpoint locally.
- [OpenAI-Compatible Server — vLLM Documentation](https://docs.vllm.ai/en/latest/serving/online_serving/openai_compatible_server/) — self-hosting Llama and other models at production throughput with continuous batching.
- [LLM-as-a-Judge — DeepEval](https://deepeval.com/blog/llm-as-a-judge) — practical guide to building and calibrating LLM-judge evaluators.
- [AI hallucination evaluations: metrics and methods — Braintrust](https://www.braintrust.dev/articles/ai-hallucination-evaluations-metrics-methods-2026) — faithfulness/factuality metrics and how to wire evals into a release process.

## Hands-on project idea

Build a **"Docs Support Agent"**: an agent that answers questions about a real open-source project's documentation (e.g. a library you use) using RAG, with tool-based retrieval rather than fixed context injection.

1. Ingest the project's docs (Markdown files or a docs site export), chunk them, embed them, and store them in a vector store (even an in-memory one is fine for this exercise).
2. Give the agent a `search_docs(query)` tool and a system prompt instructing it to cite the source file for every claim and say "not documented" rather than guess.
3. Implement the same agent loop against two backends: Claude (or GPT/Gemini) via their hosted API, and a self-hosted Llama model via Ollama, using the OpenAI-compatible endpoint for the second so the client code barely changes.
4. Add prompt caching for the system prompt and tool schema on whichever hosted provider you use, and confirm via the usage/cache fields that it's actually hitting.
5. Build a 15–20 question eval set with known-correct answers (including a few "should refuse, not documented" cases), and write an LLM-as-judge script that scores each run for faithfulness and flags any hallucinated citations. Run the eval against both backends and compare cost, latency, and judge scores.
