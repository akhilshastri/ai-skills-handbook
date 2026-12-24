---
description: "Design APIs for LLMs and agents: token streaming, stateful sessions, safe retries, rate limits and cost control for slow, non-deterministic services."
---

# API Design for AI Services

## Overview

Designing an API that fronts an LLM or an agent is a different discipline from designing a typical CRUD API, because the thing behind the endpoint is slow, non-deterministic, expensive per call, and increasingly stateful (an agent session, not a single request/response). An Agentic AI Engineer is regularly the person deciding: should this endpoint stream tokens or return a blob? Should a multi-turn agent be a stack of stateless calls or a first-class session resource? What happens when a client retries a tool call that already ran? How do you stop one user's runaway agent loop from blowing your model bill? This chapter covers API-first design principles applied to AI/agent endpoints, the sync-vs-streaming decision and how to implement it with SSE or WebSockets, designing endpoints around sessions instead of stateless calls, versioning strategy for models and prompts, rate limiting and cost control specific to token-metered backends, and idempotency/retry design for agentic tool calls where a "retry" can mean re-running a side effect, not just re-fetching data.

## Prerequisites

These chapters stand on their own. Read the matching foundations doc only if the
topic below is unfamiliar — they are reference, not a gate.

- [Python for AI Engineering](./foundations/F01-python-for-ai-engineering.md) — for the async and generator machinery behind streaming responses.
- [Auth, Identity & Secrets](./foundations/F06-auth-identity-and-secrets.md) — for the authentication layer these endpoints assume exists.
- [Python Web Frameworks](./foundations/F09-python-web-frameworks.md) — for the framework mechanism under these endpoints: WSGI vs ASGI, and why a blocking handler stops the streaming this chapter designs.

## What you'll be able to do after this chapter

- Apply API-first design principles to endpoints backed by non-deterministic, latency-variable LLM calls
- Choose between synchronous, SSE-streaming, and WebSocket transport for a given AI product surface, and implement basic SSE token streaming
- Design an API around agent sessions/conversations, including whether the client or server owns conversation state
- Version an AI API across two axes that don't exist in normal REST APIs: model version and prompt version
- Design rate limiting for token-metered backends (why request-count limits are the wrong meter) and cost-control guardrails
- Design idempotent, retry-safe tool-call and agent-action endpoints so retries can't double-execute a side effect

## API-first design principles for AI/agent endpoints

"API-first" means you design the contract — request/response shapes, error semantics, auth, versioning — before you write the implementation, and the contract is a first-class artifact (an OpenAPI spec, a documented event schema) rather than something inferred from the code. For AI services this matters more than usual, for three reasons specific to the domain:

1. **The backend is non-deterministic.** Two calls with identical input can produce different output. Your contract needs to specify what *is* guaranteed (response shape, required fields when using structured output, error codes) versus what *isn't* (exact wording, exact latency).
2. **Latency is highly variable and often long.** A classification call might return in 300ms; an agentic multi-tool-call task might run for minutes. The contract must specify upfront whether an endpoint is sync, streaming, or async/polled — callers build very different client code for each.
3. **Cost is a first-class API concern.** Every request has a real, non-trivial marginal cost tied to token count, not just server CPU. Rate limiting, quotas, and usage reporting are part of the *design*, not an ops afterthought bolted on later.

Practical consequences:

- **Design the error contract for partial success.** A tool-calling agent can fail after three of five planned actions completed. "500 Internal Server Error" throws away information the caller needs to safely retry. Return which steps succeeded, which failed, and whether it's safe to resubmit (see Idempotency below).
- **Make token/cost usage a response field, not something the caller has to infer.** Every major LLM API returns `usage` (input/output/cached tokens) on every response — your own API wrapping those calls should surface the same, so callers and your own cost dashboards agree.
- **Specify streaming vs non-streaming as part of the resource, not a client-side toggle you bolt on later** — the two have different failure modes (a dropped SSE connection mid-stream is a different problem class than a failed POST) and ideally different endpoint variants or explicit content-negotiation.
- **Treat the model identifier and the prompt as part of the versioned contract**, not internal implementation detail — see the Versioning section.

## Sync vs. streaming API patterns

### When to use each

| Pattern | Use when | Example |
|---|---|---|
| Synchronous (plain request/response) | Output is short, latency is acceptably low end-to-end, or the caller is another service (not a human waiting) | Classification, structured extraction, a short tool call |
| Server-Sent Events (SSE) | A human is watching output arrive; you want perceived-latency improvement from streaming tokens as they generate | Chat UI, any "typing" experience |
| WebSockets | You need true bidirectional, low-latency communication — the client sends events *while* the server is still producing output (interrupts, voice, live collaboration) | Voice agents, agent sessions where the user can interrupt or steer mid-turn, multi-party collaborative sessions |
| Async / polled (job + webhook or poll) | The task can run for minutes to hours and the caller shouldn't hold a connection open that whole time | Long-running agent tasks, batch processing, scheduled agent runs |

The near-universal default for token streaming is SSE, not WebSockets — it's simpler to implement, works over plain HTTP/1.1 or HTTP/2, survives most proxies and CDNs without special configuration, and gives you free browser-native reconnection semantics (`EventSource`) that a raw WebSocket doesn't. Every major provider (Anthropic, OpenAI, Google) streams tokens over SSE for exactly this reason. Reach for WebSockets only when you need the client to send data back *while* the server is mid-stream — most chat and agent UIs don't actually need that, they need "stream out, then take the next input," which SSE handles fine.

### Why SSE behaves the way it does: wire-level HTTP

Three HTTP mechanics explain why SSE is trivial to add and easy to trip over in production.

**Connection limits.** Under HTTP/1.1, browsers cap concurrent connections per origin at around 6 — a limit that's been the de facto standard across Chrome, Firefox, and Safari for over a decade, because each connection does its own slow-start and head-of-line blocking. Every open SSE stream to `api.example.com` holds one of those 6 slots for as long as it stays open. A page with two chat panes open, each holding a stream, plus a handful of ordinary background requests, can hit that ceiling and start silently queuing unrelated API calls behind the open streams. HTTP/2 removes the problem at the root: it multiplexes many concurrent logical streams over a single TCP connection, so one open SSE stream and the rest of the page's traffic share that one connection instead of competing for a pool of 6. This is a real, practical reason to terminate SSE behind an HTTP/2-capable server or CDN rather than plain HTTP/1.1.

**Chunked transfer encoding.** An SSE response never declares a `Content-Length` — the server doesn't know how many tokens the model will generate before it finishes. Under HTTP/1.1 this requires `Transfer-Encoding: chunked`: the body is sent as a series of length-prefixed chunks, ending with a zero-length chunk, so the client can tell "still generating" apart from "connection died mid-response." HTTP/2 doesn't use the `Transfer-Encoding` header at all — the spec disallows it — because open-ended response bodies are native to how HTTP/2 frames data; there's nothing extra to configure. If you see chunked-encoding errors on an SSE endpoint, the usual cause is an intermediary (an older proxy, a WAF) still speaking strict HTTP/1.1 semantics in front of an HTTP/2-capable origin.

**Backpressure.** An LLM can generate tokens faster than a slow client — a flaky mobile connection, a throttled browser tab — can consume them. TCP's own flow control stalls the server's writes once the client's receive buffer fills, and HTTP/2 layers an explicit per-stream flow-control window on top of that, so backpressure to your proxy is handled automatically at the transport level. What *is* your responsibility: don't buffer the full model response in application memory before writing it out (that defeats the point of streaming and makes your process's memory scale with your slowest client), and set a write timeout so one stalled client can't hold a worker or connection open indefinitely.

### Implementing SSE token streaming

The wire format is a stream of `event: <type>` / `data: <json>` pairs. A minimal token-streaming proxy in front of an LLM call looks like this:

```python
# FastAPI example: proxy an LLM's streaming response as SSE to your own client
from fastapi import FastAPI
from fastapi.responses import StreamingResponse
import anthropic

app = FastAPI()
client = anthropic.Anthropic()

@app.post("/v1/chat/stream")
async def chat_stream(body: dict):
    def event_generator():
        with client.messages.stream(
            model="claude-opus-5",
            max_tokens=1024,
            messages=body["messages"],
        ) as stream:
            for event in stream:
                if event.type == "content_block_delta" and event.delta.type == "text_delta":
                    yield f"event: token\ndata: {event.delta.text!r}\n\n"
            yield "event: done\ndata: {}\n\n"

    return StreamingResponse(event_generator(), media_type="text/event-stream")
```

Design details that matter in production, not just the demo:

- **Send periodic keepalive comments** (a line starting with `:`) every 15–30 seconds on idle streams so intermediate proxies and load balancers don't time out the connection.
- **Define an explicit event schema**, not just raw text chunks: at minimum `token` (incremental content), `tool_call` (the model wants to call a tool), `error`, and `done`. This mirrors what Anthropic's and OpenAI's own streaming APIs do (`content_block_delta`, `message_stop`, etc.) — don't invent a shape the underlying provider doesn't already give you a reason to.
- **Support resume/reconnect.** A dropped connection mid-generation shouldn't force the whole request to restart from token zero — track a cursor or event ID so the client can reconnect and continue from where it left off, the way Anthropic's own agent session streams support consolidating history after a reconnect.

::: warning Disable upstream buffering explicitly
Nginx and some CDNs buffer proxied responses by default, which defeats streaming entirely — tokens arrive all at once when the model finishes, not incrementally. Set `X-Accel-Buffering: no` (Nginx) or the CDN's equivalent, or the "real-time" chat UI you built will silently render like a slow blocking call.
:::

```mermaid
sequenceDiagram
    participant C as Client (browser)
    participant S as Your API server
    participant M as LLM provider (SSE)

    C->>S: POST /v1/chat/stream
    activate S
    S->>M: messages.stream(...)
    activate M
    loop while generating
        M-->>S: content_block_delta (text_delta)
        S-->>C: event: token\ndata: "..."
    end
    M-->>S: message_stop
    deactivate M
    S-->>C: event: done\ndata: {}
    deactivate S
    Note over C,S: If connection drops mid-stream,<br/>client reconnects with last-seen<br/>cursor to resume, not restart.
```

## Designing endpoints around sessions vs. stateless calls

Every underlying model API is stateless at the wire level (you resend history each call) or, increasingly, offers a stateful session primitive server-side. Your own API needs to make a deliberate choice about which model it exposes to *its* callers, and the two are genuinely different designs, not just an implementation detail:

**Stateless-call design** — the client owns and resends the full conversation on every request (`POST /v1/chat` with the full `messages` array each time). Simple, cacheable, horizontally trivial to scale, and matches how Anthropic's Messages API and OpenAI's Chat Completions API work natively. The downside: every request re-sends and re-bills (partially mitigated by prompt caching) the entire history, and the client is responsible for context-window management, truncation, and compaction.

**Session/conversation-resource design** — a session is a first-class resource with its own ID and lifecycle (`POST /v1/sessions` → `POST /v1/sessions/{id}/events` → `GET /v1/sessions/{id}/events/stream`). The server owns history, tool execution state, and often a persistent sandbox or filesystem. Three real APIs now use this shape, each a variant on the same idea: OpenAI's Responses API chains responses server-side via `previous_response_id`; Google's Interactions API (GA since mid-2026) does the same via `previous_interaction_id`; and Anthropic's Managed Agents API goes further into full session ownership for long-running, tool-heavy agent work — sessions transition through a status lifecycle (`running` → `idle` → `terminated`, with a `rescheduled` state while a transient error is retried automatically), accept new events at any time, and can be interrupted or steered mid-run.

```mermaid
flowchart TD
    subgraph Stateless["Stateless-call design"]
        SC1["Client stores full history"] --> SC2["POST /chat + entire messages[]"]
        SC2 --> SC3["Server: no memory between calls"]
    end
    subgraph Session["Session-resource design"]
        SS1["POST /sessions → session_id"] --> SS2["POST /sessions/id/events<br/>(send message)"]
        SS2 --> SS3["GET /sessions/id/events/stream<br/>(SSE, server-owned history)"]
        SS3 --> SS4["Session persists: idle ⇄ running<br/>until terminated"]
    end
```

Choose session design when: the agent runs multi-step tool use over minutes, needs a persistent sandbox/filesystem, or must support mid-run steering/interruption. Choose stateless design when: each call is short and independent, you want maximum cacheability and horizontal scalability, or you don't want to own conversation-state storage and lifecycle at all.

A subtlety worth designing for explicitly: **who can see partial state while a session is "running"?** If two clients (e.g. a web tab and a mobile app) both attach to the same session's event stream, your API needs event ordering and idempotent event IDs so a client that reconnects mid-session can fetch history and dedupe against events it already saw, rather than double-rendering or missing messages emitted during the gap.

## Versioning and backward compatibility for models and prompts

AI APIs have two extra versioning axes that a normal REST API doesn't: **the underlying model** and **the prompt** that drives it. Both can change behavior even when your endpoint's request/response *schema* hasn't changed at all — this is the failure mode unique to this domain: a client sees a silently different answer distribution with an unchanged contract.

**Model versioning.** Pin the model explicitly in your own API surface (`model: "acme-support-agent-v3"` mapping internally to, say, `claude-opus-5`), rather than exposing the raw upstream model string to your callers. This buys you the ability to swap the underlying provider model, run two model versions side by side for a gradual rollout, and roll back a regression without breaking your own API contract. When the underlying provider deprecates a model, your indirection layer absorbs that migration in one place instead of every caller needing to change their integration.

**Prompt versioning.** Treat prompts (system prompts, few-shot examples, tool descriptions) with the same discipline as application code: version-controlled, code-reviewed, and tested before deploy, with a fast rollback path that doesn't require a full service redeploy. A common production pattern is to store prompt versions in a config service or feature-flag system so a prompt regression can be rolled back in seconds, and to log which prompt version produced each response so a quality regression can be traced back to the exact change that caused it.

**Backward compatibility practices that carry over from normal API design, with an AI-specific twist:**

- Additive changes (new optional response field, new optional tool) are non-breaking, as usual.
- Changing a structured-output schema's `required` fields, or narrowing an enum, is breaking — treat it exactly like a breaking REST schema change and version the endpoint (`/v2/...`) or the schema identifier.
- **New here:** a materially different model or prompt behind an *unchanged* schema is a soft breaking change — the shape is identical but behavior distribution shifted. Give callers a way to pin ("give me the last known-good agent version") and a way to observe drift (log model/prompt version alongside output so a regression can be attributed), the same way Anthropic's Managed Agents versions an agent config and lets a session pin to a specific version number for reproducibility.

## Rate limiting and cost control for LLM-backed APIs

The core insight that differs from a normal API: **request count is the wrong meter.** A single call with a 200,000-token context costs as much compute as fifty calls with a 4,000-token prompt — rate-limiting by requests-per-minute alone does nothing to stop one expensive call from consuming your entire budget. Every major provider (and any AI gateway you build) rate-limits on **tokens per minute (TPM)** in addition to requests per minute (RPM), and often adds a **tokens-per-day** quota as a hard budget ceiling.

Design elements for a token-metered rate limiter:

```
Rate limit tiers (per API key or per tenant):
  requests_per_minute:  600     # guards against request-storm / retry loops
  tokens_per_minute:    200_000 # guards against runaway cost, the primary meter
  tokens_per_day:       5_000_000  # hard daily budget ceiling
```

- **Estimate before you spend.** Call the provider's token-counting endpoint (or a local tokenizer) on the assembled prompt *before* sending the generation request, so you can reject an over-budget request before paying for it, not after.
- **429 with `Retry-After`, and the client-facing headers to act on it.** Return standard `x-ratelimit-limit-*` / `x-ratelimit-remaining-*` headers so well-behaved clients back off proactively instead of hammering retries.
- **Separate limits per cost tier.** An agent that calls a large frontier model per step should draw from a different budget than one that calls a small model — don't let a cheap workload's volume starve an expensive workload's quota, and vice versa.
- **Budget the agent loop itself, not just the endpoint.** An agentic loop that retries a failing tool call 12 times can spend far more than a single bad prompt — cap max tool-call iterations and total token spend *per task*, not just per HTTP request, and consider provider-native mechanisms (e.g. task budgets that give the model itself a token countdown so it wraps up gracefully instead of being cut off mid-thought).
- **Route by cost/complexity when you can.** A classifier or simple heuristic that routes trivial queries to a cheap, fast model and only escalates genuinely hard queries to your most expensive model is one of the highest-leverage cost controls available, and belongs in the API's routing layer, not left to each caller to hand-pick a model.

## Idempotency and retry design for agentic tool calls

This is the concern most specific to *agentic* systems, as distinct from plain LLM APIs. LLM agents retry tool calls routinely — timeouts, rate limits, and model uncertainty all trigger retries — and unlike a `GET`, a tool call is very often a side effect (charge a card, send an email, create a ticket). A naive retry can duplicate that side effect.

**The idempotency-key pattern**, borrowed directly from payment APIs like Stripe: the caller (here, your agent's tool-execution layer) generates a unique key per logical operation and sends it with the request. The server persists the result keyed by that value; a retry with the same key returns the cached result instead of re-executing.

```python
def execute_tool_call(tool_name: str, tool_input: dict, idempotency_key: str) -> dict:
    cached = idempotency_store.get(idempotency_key)
    if cached is not None:
        return cached  # already executed — return prior result, don't re-run

    result = dispatch(tool_name, tool_input)          # the actual side effect
    idempotency_store.set(idempotency_key, result, ttl_hours=24)
    return result
```

Design points specific to agent tool calls:

::: warning Derive the key from the operation's meaning, not a fresh random value per attempt
If the agent's tool-call framework or your own layer generates a *new* UUID on every retry, idempotency is defeated by construction — every "retry" looks like a first attempt to the idempotency store. The key must be stable across retries of the *same* logical action (e.g. a hash of `{tool_name, normalized_input, conversation_turn_id}`), generated once when the action is first proposed, not once per HTTP call.
:::

- **Make idempotency a framework guarantee, not a per-tool opt-in.** If every tool author has to remember to implement it, some won't. Enforce it at the tool-dispatch layer: every write/side-effecting tool call is wrapped with the idempotency-key check before your code, regardless of which tool it is.
- **Model long-running tool actions as a state machine, not one atomic call.** For an operation that takes real time (provisioning a resource, running a multi-step workflow), track a checkpoint state so a retry resumes from the last completed step instead of restarting the whole operation.
- **Cap retries with a budget, and surface partial failure explicitly.** A tool-call loop that retries indefinitely against a misbehaving downstream system is both a cost problem (see Rate limiting above) and a reliability problem — set a max-retry count per action and, on exhaustion, return a clear "this step failed, here's what already succeeded" response rather than a bare 500.
- **For systems with no native idempotency support** (a third-party email API with no idempotency key, for instance), fall back to application-level dedup: check a sent-log keyed by the same stable hash before performing the action, since there is nothing on the far side to rely on.

```mermaid
sequenceDiagram
    participant Agent as Agent loop
    participant TD as Tool dispatch layer
    participant Store as Idempotency store
    participant API as Downstream side-effect API

    Agent->>TD: call create_ticket(input), key=hash(tool, input, turn)
    TD->>Store: lookup(key)
    alt key seen before
        Store-->>TD: cached result
        TD-->>Agent: return cached result (no re-execution)
    else first attempt
        Store-->>TD: miss
        TD->>API: execute side effect
        API-->>TD: result
        TD->>Store: persist(key, result, ttl=24h)
        TD-->>Agent: return result
    end
    Note over Agent,API: A network-timeout retry from the agent<br/>reuses the same key and hits the cache path,<br/>never double-creating the ticket.
```

## Sources & further reading

- [Streaming Messages — Claude Docs](https://platform.claude.com/docs/en/build-with-claude/streaming) — SSE event types, error recovery, and streaming with tool use / thinking.
- [Transfer-Encoding header — MDN](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Transfer-Encoding) — chunked transfer encoding, how it enables unknown-length streaming bodies, and why HTTP/2 disallows the header entirely.
- [Migrate to the Responses API — OpenAI API](https://developers.openai.com/api/docs/guides/migrate-to-responses) — OpenAI's stateful, server-managed conversation model (`previous_response_id`) versus stateless Chat Completions.
- [Rate limits — OpenAI API](https://developers.openai.com/api/docs/guides/rate-limits) — RPM/TPM/RPD limit categories and how they're enforced.
- [Claude Managed Agents overview](https://platform.claude.com/docs/en/managed-agents/overview) — a production example of session-resource API design: agent config, environment, session lifecycle, and event streaming.
- [Gemini API — generateContent / Interactions API](https://ai.google.dev/gemini-api/docs/interactions) — Gemini's stateful and stateless conversation modes and context caching.
- [Designing robust and predictable APIs with idempotency — Stripe](https://stripe.com/blog/idempotency) — the canonical idempotency-key pattern this chapter's tool-call design is adapted from.
- [Rate Limit LLM APIs by Tokens Not Requests — Zuplo](https://zuplo.com/blog/rate-limit-llm-apis-by-tokens-not-requests) — why token-based limits are the correct meter for LLM-backed endpoints.
- [Prompt Versioning: The Complete Guide — Agenta](https://agenta.ai/blog/prompt-versioning-guide) — treating prompts as versioned, tested, rollback-able artifacts in production.

## Hands-on project idea

Build a small **"Agent Gateway"** service that sits in front of a hosted LLM API (Claude, GPT, or Gemini) and exposes three endpoints demonstrating the patterns in this chapter:

1. `POST /v1/chat` — a plain synchronous endpoint for short requests, returning `usage` token counts in the response body.
2. `POST /v1/chat/stream` — the same underlying call, but streamed to the client over SSE with a defined event schema (`token`, `tool_call`, `error`, `done`), including a keepalive comment every 20 seconds.
3. `POST /v1/sessions` + `POST /v1/sessions/{id}/events` + `GET /v1/sessions/{id}/events/stream` — a session-resource API in front of a multi-turn agent with at least one tool that has a real (or simulated) side effect.

Then add, in order: (a) a token-bucket rate limiter keyed on tokens-per-minute rather than requests-per-minute, tested by sending one huge request and confirming it's rejected before generation starts; (b) an idempotency-key wrapper around the tool-dispatch layer, tested by firing the same logical tool call twice with the same key and confirming the side effect only happens once; and (c) a `model_version` and `prompt_version` field on every response, with a simple in-memory rollback endpoint that reverts to the previous prompt version.
