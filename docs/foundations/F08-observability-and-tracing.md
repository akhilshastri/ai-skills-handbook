---
description: "Trace LLM agents with OpenTelemetry: GenAI conventions, spans for the agent loop, and token and cost metrics that show what really happened."
---

# Observability & Tracing for Agent Systems

## Overview

A single user request to an agent can fan out into a dozen model calls, several tool calls, a couple of retries, and maybe a sub-agent invocation — and a flat request log (one line in, one line out) throws away exactly the structure you need to debug or monitor any of that: which call retried, which tool call a model call was waiting on, how much of the total latency was generation versus tool execution. This doc covers how to instrument an agent system so that structure survives — as a **trace**: a tree of timed, nested spans that captures causality, not just a sequence of events. The mechanism the industry has converged on is OpenTelemetry (OTel), the vendor-neutral tracing/metrics/logging standard, extended with a GenAI-specific set of semantic conventions that define standard span names and attributes for model calls, tool calls, and agents. This doc is about observability and tracing mechanics only — evaluation (LLM-as-judge, golden sets, faithfulness scoring) is covered in `docs/05` and `docs/07`; this doc stops at how a trace links to an eval result.

## What you'll be able to do after this doc

- Explain why flat request logging loses the causal structure an agent system needs to debug
- Design a span tree for an agent loop — turn, model call, tool call, retry — using OpenTelemetry's GenAI semantic conventions
- Instrument token usage and cost as first-class, queryable metrics, not an afterthought
- Capture enough state on a trace (prompt version, model version, retrieved context IDs, tool-call sequence) to reproduce a bad output later
- Turn a flagged production trace into a regression test case
- Decide what must never leave your process boundary when exporting traces to a third-party backend

## Why flat logging breaks down for agent systems

A conventional web service logs one line per request: method, path, status, latency. That works because one request roughly equals one unit of work. An agent request doesn't have that property — a single user turn can trigger multiple model calls (the agent reasons, calls a tool, reasons again), each of which can retry, and any of which might itself invoke a sub-agent. Logging each of those as an independent flat line reconstructs *that things happened*, not *how they related to each other*: which retry belongs to which call, whether a tool call blocked the next model call or ran in parallel, where the actual latency went.

A **trace** fixes this by making the causal structure explicit: a tree of **spans**, each with a start time, an end time, attributes, and a parent, all sharing one trace ID. The root span is the overall request; every model call, tool call, and retry is a child span nested under whatever it happened as part of. This is standard distributed tracing, applied to an agent loop instead of a network of microservices — same mechanism, agent-shaped payload.

## OpenTelemetry and the GenAI semantic conventions

OpenTelemetry is the vendor-neutral, CNCF-hosted specification (with SDKs across languages) for traces, metrics, and logs — the point of using it rather than a bespoke logging format is that your traces work with whatever backend you route them to, and don't lock you into one vendor's collector. On top of core OTel, the **GenAI semantic conventions** define a standard `gen_ai.*` attribute namespace, span-naming pattern, and metric set specifically for model calls, tool calls, and agents, so traces from different frameworks and different teams end up comparable instead of each one inventing its own attribute names for "which model" and "how many tokens."

::: warning
As of mid-2026, the GenAI semantic conventions are genuinely still moving. In June 2026 they were split out of OpenTelemetry's core semantic-conventions repository into their own (`open-telemetry/semantic-conventions-genai`), specifically so this fast-moving area could iterate independently of the slower, stability-bound core spec — that's an organizational change, not a graduation to stable. Every span, attribute, and metric in the GenAI conventions is still marked **Development** status: nothing is Stable yet, and attribute names can still change between releases. Adopt it anyway — it's already what most GenAI auto-instrumentation libraries emit — but pin instrumentation library versions and expect renames rather than treating the attribute names below as permanent.
:::

## Span structure for an agent loop

The GenAI conventions define `gen_ai.operation.name` values for the operations that make up an agent loop: `invoke_agent`, `chat`, `execute_tool`, `embeddings`, `retrieval`, and `generate_content`. Spans are named by pattern — `"{operation.name} {request.model}"`, e.g. `"chat claude-opus-5"` or `"execute_tool search_kb"` — and nest the way you'd expect an agent loop to: an `invoke_agent` span as the root for one agent invocation, containing `chat` spans for each model call and `execute_tool` spans for each tool call, with a nested `invoke_agent` span if a sub-agent gets called.

```mermaid
flowchart TD
    A["invoke_agent triage-agent<br/>(root span, one per turn)"] --> B["chat claude-opus-5<br/>attempt 1"]
    B -->|timeout| C["chat claude-opus-5<br/>attempt 2 (retry)"]
    C --> D["execute_tool search_kb<br/>(tool call)"]
    D --> E["chat claude-opus-5<br/>final response"]
    E --> F["invoke_agent refund-subagent<br/>(nested agent)"]
    F --> G["chat claude-haiku<br/>refund check"]
    F --> H["execute_tool issue_refund"]
```

Key attributes per span type:

- **Agent span** — `gen_ai.agent.id`, `gen_ai.agent.name`, `gen_ai.agent.description`, `gen_ai.agent.version`
- **Chat span** — `gen_ai.provider.name`, `gen_ai.request.model` / `gen_ai.response.model`, request parameters (temperature, max_tokens), `gen_ai.usage.input_tokens` / `gen_ai.usage.output_tokens`, `gen_ai.response.finish_reasons`, `gen_ai.conversation.id`
- **Tool span** — the tool name, a tool-call ID (to correlate a call with its result), and `error.type` if execution failed

**Retries** should be modeled as their own span (or span event) under the same logical operation, not as a silent overwrite of the failed attempt — you want the trace to show "attempt 1 timed out, attempt 2 succeeded," not just the final success with the failure invisible.

## Token count and cost as first-class metrics

The GenAI conventions define client-side metrics — `gen_ai.client.token.usage` (input/output token histograms), `gen_ai.client.operation.duration`, and streaming-specific latency metrics (time to first chunk, time per output chunk) — broken down by operation, provider, and model. There's deliberately no built-in cost metric in the spec: cost is tokens × your specific provider price table, which varies by model, tier, and contract in ways the spec can't know. Compute it yourself, downstream of token usage, with the *same dimensions* — model, provider, and crucially your own tenant/customer/tool attributes — so cost rolls up per request, per tenant, and per tool exactly the way token usage does. Treat this like you'd treat latency or error-rate SLOs: dashboard it from day one, not after the first unexpectedly large bill.

## Reproducing a bad output

When the "bug" is a model's reasoning, you can't set a breakpoint — the only way to reproduce it is to have captured, at the time, everything that fed the decision:

- **Prompt version** — which version of the system prompt was in effect (see the prompts-as-code discipline in `docs/07`)
- **Model version** — the exact model string, not just the family, since provider-side updates change behavior under an unchanged prompt
- **Retrieved context IDs** — not necessarily the full text, but enough of an ID to look up exactly what was in context at generation time (this is where `F05`'s ingestion metadata pays off — a chunk with a stable ID and source is what makes this lookup possible)
- **The full tool-call sequence**, with arguments and results, in order

Recorded as span attributes, this turns one trace ID into the agent-system equivalent of a core dump: enough to reconstruct exactly what happened, rather than trying to guess from the final output alone.

## Trace-to-eval linkage

A production trace becomes a regression case the moment it's flagged — by a user complaint, a low eval score, or manual review. The trace already has what's needed: prompt version, retrieved context IDs, and the tool-call sequence extract directly into a new entry in the golden set that `docs/07`'s eval-gated CI pipeline runs against, so the exact failure that happened once gets checked on every future prompt or model change. The trace is the raw material; scoring it, deciding a pass/fail threshold, and gating a release on it is eval strategy, covered in `docs/05` and `docs/07` — this doc stops at getting the trace captured in the first place.

## Privacy: what not to ship to a third-party backend

Prompts and completions are user data, and the GenAI conventions treat them accordingly: `gen_ai.input.messages` and `gen_ai.output.messages` are **opt-in**, off by default, and explicitly documented as likely to contain sensitive information including PII. The same is true of retrieved context text and system instructions — RAG context is frequently the exact sensitive data the agent exists to search over.

::: danger
Default to capturing IDs, not raw content, wherever an ID is enough to look the content up later in a system you control — this is exactly what the source and section metadata from `F05` makes possible. If raw content capture is genuinely necessary for debugging, keep it in your own retention-controlled store rather than exporting it to a third-party observability backend, or redact known-sensitive fields before export. Trace data deserves the same access and retention policy as the production data it was derived from — it is not generic engineering logs.
:::

## Where this shows up in the handbook

- `docs/07-software-engineering-practices-for-ai.md` — owns eval strategy, CI gating, and treating a production incident as a missing eval case.
- `docs/05-llm-application-development.md` — owns LLM-as-judge evaluation and faithfulness scoring for the traces this doc captures.
- `docs/06-api-design-for-ai-services.md` — owns idempotency and retry design for agentic tool calls, which is what the retry spans in this doc's trace tree are recording.
- `docs/08-system-and-data-architecture-patterns.md` — owns the event-driven infrastructure a trace pipeline (collectors, exporters) typically runs alongside.

## Sources & further reading

- [Inside the LLM Call: GenAI Observability with OpenTelemetry — OpenTelemetry Blog](https://opentelemetry.io/blog/2026/genai-observability/) — official walkthrough of agent span nesting, key attributes, and the opt-in content-capture model.
- [Traces — OpenTelemetry](https://opentelemetry.io/docs/concepts/signals/traces/) — spans, parent/child nesting, and trace context fundamentals.
- [gen-ai-spans.md — semantic-conventions-genai](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/gen-ai/gen-ai-spans.md) — `gen_ai.operation.name` values, span naming pattern, and chat-span attributes.
- [gen-ai-agent-spans.md — semantic-conventions-genai](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/gen-ai/gen-ai-agent-spans.md) — `invoke_agent` span structure and agent-specific attributes.
- [gen-ai-metrics.md — semantic-conventions-genai](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/gen-ai/gen-ai-metrics.md) — token usage, operation duration, and streaming latency metrics.
- [gen-ai-events.md — semantic-conventions-genai](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/gen-ai/gen-ai-events.md) — the opt-in requirement and PII warnings for prompt/completion content capture.

## Hands-on project idea

Instrument a small two-tool agent (e.g. `search_kb` and `create_ticket` from the `docs/07` triage-agent example) with OpenTelemetry:

1. Wrap the agent loop in an `invoke_agent` span, and each model call and tool call in `chat` / `execute_tool` child spans, following the GenAI conventions' naming pattern and attributes.
2. Force one model call to fail and retry, and confirm the retry shows up as a distinguishable span in the trace rather than silently vanishing.
3. Add token-usage and duration metrics, and compute a derived cost metric from token usage broken down by model and a synthetic tenant ID.
4. Deliberately trigger a bad output, and confirm the trace alone (prompt version, model version, retrieved context IDs, tool sequence) is enough to reproduce it without re-running anything live.
5. Export the trace to a local OTel collector with content capture off by default, then turn it on for one debug session and confirm exactly what changes in the exported payload.
