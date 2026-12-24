---
description: "TypeScript patterns for AI services and MCP servers: turning Zod schemas into JSON Schema tool definitions, discriminated unions and async iterators."
---

# TypeScript for AI Services

## Overview

Most of this handbook's code is Python, because most of the AI/ML ecosystem — the frameworks in docs/02, the libraries in docs/03 — is Python-first. TypeScript earns a place here for a narrower reason: the MCP TypeScript SDK is a first-class, equally-official implementation of the protocol docs/04 covers, and a real share of production AI services are TypeScript because that's what the surrounding application already is. This doc is not a TypeScript tutorial — it assumes you already write TypeScript fluently. It covers the small set of patterns specific to building an AI service in TypeScript: how a runtime schema becomes a tool definition, how to type a response that might be text or a tool call, and how to consume a token stream.

## What you'll be able to do after this doc

- Decide honestly whether a given piece of AI work belongs in TypeScript or Python, instead of defaulting to whichever language you're more comfortable in.
- Define a Zod schema and convert it to JSON Schema, the exact mechanism the MCP TypeScript SDK uses for tool definitions.
- Model a "text or tool call" API response as a discriminated union so the compiler — not a runtime `if` chain — enforces you've handled both cases.
- Consume a streamed model response with an async iterator or a `ReadableStream`.

---

## 1. When TypeScript is the right call for AI work

TypeScript is a strong choice for the layer *around* a model call: API routes, an MCP server meant to run inside a Node/Bun-based toolchain (a VS Code extension, a CLI), a streaming backend for a web app. It's the obvious choice specifically when the **consumer** is already a TypeScript codebase — a Next.js app calling a model from its own backend doesn't benefit from a second language and a network hop just to reach "the AI part."

[F12 — Python vs JavaScript/TypeScript](./F12-python-vs-javascript-typescript.md) works through the language-level comparison behind this section — type systems, concurrency models, object models, and the gotchas that survive code review. This section is the decision; that doc is the reasoning.

It's the wrong choice where the work is numerical or research-grade: there's no TypeScript equivalent of PyTorch, scikit-learn, or the eval/data tooling that leans on NumPy and Pandas (docs/03 owns that ecosystem). Training a model, running local tensor inference, or building a statistically serious eval harness is Python's territory regardless of what language the surrounding service is written in. The realistic split on a real team: Python for anything numerical or model-adjacent, TypeScript for the request/response and orchestration layer wrapped around it — and MCP servers can legitimately go either way, since the protocol (docs/04) doesn't care which SDK implements it.

---

## 2. Zod and JSON Schema

### 2.1 Defining a schema with Zod

Zod defines a runtime validator and a static TypeScript type from a single declaration — the type is inferred, not hand-written and kept in sync by hand.

```typescript
import { z } from "zod";

const SearchDocsArgs = z.object({
  query: z.string().min(1).describe("The search query text"),
  maxResults: z.number().int().min(1).max(20).default(5),
});

type SearchDocsArgs = z.infer<typeof SearchDocsArgs>;
```

### 2.2 Converting a schema to JSON Schema

Zod v4 ships a built-in converter, `z.toJSONSchema()`:

```typescript
const schema = z.toJSONSchema(SearchDocsArgs);
// {
//   type: "object",
//   properties: {
//     query: { type: "string", minLength: 1, description: "The search query text" },
//     maxResults: { type: "integer", minimum: 1, maximum: 20, default: 5 },
//   },
//   required: ["query"],
// }
```

This is the exact pattern docs/04's TypeScript MCP server example uses: a tool's input schema is written once as a Zod object, and the SDK calls the equivalent of `z.toJSONSchema()` internally to build the `tools/list` response a client receives. It's the same role `model_json_schema()` plays for a Python Pydantic model (F01, section 1.3) — same shape crossing the wire, different language generating it.

```mermaid
flowchart LR
    A[Zod schema] --> B["z.toJSONSchema()"]
    B --> C[MCP tools/list response]
    D[Pydantic BaseModel] -.same wire shape, other runtime.-> C
```

---

## 3. Typing model responses with discriminated unions

A tool-calling model's response is one of a few distinct shapes — plain text, or a request to call a tool — and a discriminated union lets the compiler enforce that every shape is handled, rather than trusting a runtime check that a field exists.

```typescript
type AgentResult =
  | { type: "text"; content: string }
  | { type: "tool_call"; toolName: string; args: Record<string, unknown> };

const handleResult = (result: AgentResult): string => {
  switch (result.type) {
    case "text":
      return result.content;
    case "tool_call":
      return runTool(result.toolName, result.args);
  }
};
```

Inside each `case`, TypeScript narrows `result` to that exact variant — `result.content` is only visible in the `"text"` branch, `result.toolName` only in the `"tool_call"` branch — because `type` is the shared discriminant field. Model this loosely (an `any`, or optional fields on one flat interface) and the same bug class always shows up eventually: code that reads `result.content` on a response that was actually a tool call, caught at runtime instead of at compile time.

---

## 4. Async iterators and ReadableStream

A streamed model response arrives as either a `ReadableStream` (from `fetch`) or an async iterable exposed directly by an SDK. Both are consumed the same way, with `for await`:

```typescript
const consumeStream = async (stream: ReadableStream<Uint8Array>) => {
  const decoder = new TextDecoder();
  for await (const chunk of stream) {
    process.stdout.write(decoder.decode(chunk, { stream: true }));
  }
};
```

```typescript
for await (const event of modelStream) {
  if (event.type === "content_block_delta") {
    process.stdout.write(event.delta.text);
  }
}
```

`ReadableStream` implements the async iterable protocol directly, so `for await...of` works on it without any adapter code. docs/06 owns the wire format underneath this (SSE framing, event types) — this section is only the consumption-side language mechanic: a stream, iterated one chunk at a time, same as the generator pattern in F01 section 4.1.

---

## 5. Runtime note: bun over node

Every command in this handbook's TypeScript examples uses `bun`, not `node` — it runs `.ts` files directly with no separate build step, which matters for something as small as an MCP server or a Lambda-style handler where a bundler in the loop is pure overhead.

```bash
bun add zod @modelcontextprotocol/sdk
bun run server.ts
bun test
```

---

## Where this shows up in the handbook

- `docs/04-model-context-protocol-mcp.md` — the TypeScript MCP server example defines its tools with Zod schemas exactly as shown in section 2.
- `docs/06-api-design-for-ai-services.md` — a TypeScript SSE-streaming backend consumes and forwards chunks the way section 4 shows.
- `docs/05-llm-application-development.md` — the text-vs-tool-call response shape in section 3 mirrors the tool-use response format discussed there.

## Sources & further reading

- [Intro — Zod](https://zod.dev/) — official Zod docs, v4, referenced in section 2.1.
- [JSON Schema — Zod](https://zod.dev/json-schema) — official docs for `z.toJSONSchema()`, referenced in section 2.2.
- [Narrowing — TypeScript Handbook](https://www.typescriptlang.org/docs/handbook/2/narrowing.html) — official TypeScript docs covering discriminated unions, referenced in section 3.
- [ReadableStream — MDN](https://developer.mozilla.org/en-US/docs/Web/API/ReadableStream) — Web API reference covering async iteration over a stream, referenced in section 4.
- [Welcome to Bun — Bun Docs](https://bun.sh/docs) — official Bun documentation home, referenced in section 5.

## Hands-on project idea

Build a two-tool MCP server in TypeScript with the official SDK, defining each tool's input with a Zod schema. Run it with `bun run server.ts`, connect the MCP Inspector, and read the raw `tools/list` response it returns. Then compare it side by side against the same two tools built in Python with Pydantic (F01's hands-on project) — same tool names, same argument shapes — and confirm the JSON Schema each produces is equivalent, modulo key ordering.
