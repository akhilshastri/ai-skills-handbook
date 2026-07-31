# System and Data Architecture Patterns

## Overview

An agentic AI system is a distributed system: a model that reasons, one or more tool servers it calls, a store of retrieved knowledge, and — as soon as more than one agent is involved — a coordination layer between them. The architectural decisions that make or break this system are the same ones that make or break any distributed system (clear service boundaries, well-defined APIs, decoupled communication) but applied to components that are new to most engineers: tool servers exposed over the Model Context Protocol (MCP), vector stores as a first-class data tier, and orchestration that has to tolerate a slow, occasionally-wrong reasoning engine in the critical path. An Agentic AI Engineer needs to know when to split an agent system into services versus keep it a modular monolith, when an event bus beats a synchronous call for multi-agent coordination, and when to buy a managed platform (Bedrock, Foundry, Gemini Enterprise) instead of operating the pieces yourself. This chapter builds that judgment from API-first design up through managed-platform trade-offs.

## What you'll be able to do after this chapter

- Design an API-first contract for an agent or tool service before writing its implementation
- Decide whether to split an agent system into microservices (agent, tool server, MCP server, vector store) or keep it consolidated, based on real scaling and ownership signals
- Stand up an MCP server as a clean service boundary for tool access, and reason about its transport and security model
- Design an event-driven pipeline where a message queue or event bus triggers agent workflows and coordinates multiple agents asynchronously
- Evaluate managed AI platforms (Amazon Bedrock AgentCore, Microsoft Foundry Agent Service, Google Gemini Enterprise Agent Platform) against self-hosting, using cost, control, and lock-in as explicit criteria
- Choose between a managed vector database and a self-hosted one (e.g., pgvector) based on scale and operational overhead

## API-first design as an architectural discipline

**Explanation.** API-first means the contract — request/response shape, error semantics, versioning — is designed and agreed on before implementation, and the implementation is judged against that contract rather than the contract being reverse-engineered from whatever the code happens to do. For agentic systems this discipline matters more than usual, for two reasons. First, an agent's "clients" are often other agents or an orchestrator, not a human clicking a UI — so an ambiguous or leaky API becomes a reasoning problem for a model, not just an integration bug for a developer. Second, every tool an agent can call is effectively a new API surface with security and cost implications, so its schema needs to be as precise as a public API: strict typing, explicit required/optional fields, and error responses the *model* can act on (not just the machine).

Concretely, this means defining the tool/agent contract in a schema-first artifact (OpenAPI, JSON Schema, or an MCP tool definition) before writing the handler, and treating that schema as the reviewable, versioned source of truth — the same discipline used for any public API.

```yaml
# tools/issue_refund.schema.yaml — the contract an agent (or another service) calls against
name: issue_refund
description: >
  Issues a refund for a given order. Only call this after confirming the
  order ID exists and the requested amount does not exceed the order total.
input_schema:
  type: object
  properties:
    order_id: { type: string, pattern: "^ORD-[0-9]{6}$" }
    amount_cents: { type: integer, minimum: 1 }
    reason: { type: string, enum: [damaged, not_received, duplicate, other] }
  required: [order_id, amount_cents, reason]
responses:
  200: { description: "Refund issued", schema: { refund_id: string, status: string } }
  409: { description: "Amount exceeds order total — do not retry, ask the customer to clarify" }
  404: { description: "Order not found — verify the order_id with lookup_order first" }
```

Note the error descriptions are written for a model to read and act on ("do not retry," "verify with lookup_order first"), not just for a developer debugging a stack trace — this is the API-first mindset extended to an audience that includes an LLM.

## Microservices patterns applied to agent systems

**Explanation.** A minimal agentic system already has natural service boundaries, even before you consciously choose "microservices": the **agent** (the reasoning loop that calls a model and decides what to do), the **tool server(s)** (that execute actions — hit a database, call a payment API, send an email), an **MCP server** (that exposes a set of tools/resources to any MCP-compatible agent over a standard protocol), and a **vector store** (that serves retrieved context for RAG). Splitting these into separate services buys you the usual microservices benefits — independent scaling, independent deployment, the ability to reuse a tool server across multiple agents or even multiple teams — at the usual microservices cost: network calls where there used to be function calls, and more moving parts to operate.

The MCP server deserves specific attention because it's the piece that's genuinely new to this domain. Rather than every agent implementing its own bespoke tool-calling glue for "the Jira tools" or "the internal search tools," an MCP server exposes those tools/resources/prompts once, over a standard JSON-RPC protocol, to any compliant client — an agent host connects to it the same way regardless of which model or framework it uses. This turns a tool integration from "code embedded in the agent" into "a service other agents and teams can also depend on," which is exactly the reuse argument for microservices generally. The trade-off is the same as any shared service: it needs its own versioning, uptime, and access-control story, because now multiple agents depend on it.

A reasonable default for a small team is **not** to split every one of these into its own deployable from day one — start with the agent and its tools as one service, and split out the MCP server or vector store only when a second consumer actually needs it, or when one component's scaling/security needs diverge from the rest (e.g., the vector store needs GPU-backed indexing infra the agent doesn't). This mirrors the general "monolith first" guidance for microservices, applied to agent systems.

```mermaid
flowchart TB
    subgraph Client
        UI[User / Upstream App]
    end

    subgraph Agent Tier
        Orchestrator[Agent / Orchestrator<br/>reasoning loop]
    end

    subgraph Tool Tier
        MCP[MCP Server<br/>tools + resources + prompts]
        ToolSvc[Internal Tool Server<br/>order lookup, refunds]
    end

    subgraph Data Tier
        Vec[(Vector Store<br/>embeddings + metadata)]
        DB[(Operational DB)]
    end

    UI -->|API request| Orchestrator
    Orchestrator -->|JSON-RPC over stdio/HTTP| MCP
    Orchestrator -->|REST/gRPC| ToolSvc
    MCP -->|tool call| ToolSvc
    Orchestrator -->|similarity search| Vec
    ToolSvc --> DB
```

## Event-driven architecture for agent orchestration

**Explanation.** A single request/response agent call works fine for a chat-style interaction, but breaks down once you need: an agent to react to something that happens elsewhere in the system (a new support ticket, a file upload, a webhook), multiple agents to collaborate on a task without one blocking synchronously on another, or work that's too slow for a client to wait on a live HTTP connection. Event-driven architecture solves this by decoupling *what produces an event* from *what agent reacts to it*: upstream systems publish events to a bus (a message queue or event router), rules match events and route them to the appropriate agent workflow, and the agent publishes its own result as a new event rather than returning it synchronously.

This buys three things specific to agent systems. First, backpressure — if an agent workflow is a bottleneck (because it makes several sequential model calls), a queue absorbs load instead of the producer failing or blocking. Second, fan-out — one event (e.g., "new ticket created") can trigger a triage agent, a sentiment-analysis agent, and a metrics agent independently, without the ticket-creation code knowing any of them exist. Third, asynchronous multi-agent coordination — a planning agent can emit a "subtask ready" event per step, and worker agents pick up subtasks in parallel, publishing completion events that a coordinator listens for, rather than the planner holding a synchronous connection open to each worker for the entire task duration.

```yaml
# Simplified AWS-style event rule: a new support ticket fans out to two agent workflows
Rule:
  EventPattern:
    source: ["support.tickets"]
    detail-type: ["TicketCreated"]
  Targets:
    - Arn: !Ref TriageAgentQueue      # SQS queue consumed by the triage agent
    - Arn: !Ref SentimentAgentQueue   # SQS queue consumed by a separate sentiment agent
```

```mermaid
sequenceDiagram
    participant Src as Ticketing System
    participant Bus as Event Bus (EventBridge/Kafka)
    participant Q1 as Triage Agent Queue
    participant Q2 as Sentiment Agent Queue
    participant A1 as Triage Agent
    participant A2 as Sentiment Agent
    participant Coord as Coordinator

    Src->>Bus: publish TicketCreated
    Bus->>Q1: route (fan-out)
    Bus->>Q2: route (fan-out)
    Q1->>A1: consume
    Q2->>A2: consume
    par Parallel, decoupled work
        A1->>A1: reason + call tools
        A2->>A2: reason + call tools
    end
    A1->>Bus: publish TriageComplete
    A2->>Bus: publish SentimentScored
    Bus->>Coord: route both events
    Coord->>Coord: join results, decide next step
```

A key operational detail: model calls are slow and occasionally fail, so consumers need idempotent processing (an agent might be redelivered the same event) and dead-letter queues for events that repeatedly fail agent processing — the same reliability patterns as any queue-based system, now guarding a step that costs real money and takes seconds rather than milliseconds.

## Leveraging managed services and platforms vs. self-hosting

**Explanation.** Every component in the diagrams above can be self-hosted (run your own vector index, write your own agent runtime, roll your own event bus) or bought as a managed service. The decision is a standard build-vs-buy trade-off, but the landscape of what's "buyable" for agents has matured quickly and it's worth knowing the current names, because they change often:

- **Amazon Bedrock**: the original **Bedrock Agents** offering (launched 2023) is now called **Bedrock Agents Classic** and, as of mid-2026, is closed to new customers in favor of **Amazon Bedrock AgentCore** — a fully managed runtime for deploying agents built with *any* framework (not just Bedrock's own), with separate managed pieces for Runtime, Memory, Gateway (turns APIs/Lambdas/MCP servers into agent-callable tools at scale), Identity, and a sandboxed Code Interpreter.
- **Google Cloud**: **Vertex AI Agent Builder** was rebranded in 2026 into the **Gemini Enterprise Agent Platform** (Vertex AI itself was folded into this name at Google Cloud Next 2026). Existing API endpoints and code kept working through the rename — the underlying Agent Engine, Agent Development Kit, and Agent Garden concepts persisted under the new umbrella name.
- **Microsoft Azure**: **Azure AI Foundry Agent Service** — now generally referred to as **Microsoft Foundry Agent Service** — offers both "prompt agents" (fully managed, no infrastructure to run) and "hosted agents" (bring your own framework — LangGraph, OpenAI Agents SDK, Anthropic's Agent SDK, or custom code — packaged as a container and run on a managed endpoint with identity, scaling, and observability built in).
- **Managed vector databases** (Pinecone, or Weaviate Cloud) trade an operational team for a per-vector bill; **pgvector** (a Postgres extension) trades a small amount of ops work for keeping vector data next to the rest of your relational data with no new service to authenticate against. Below roughly 10M vectors, pgvector is often both cheaper and simpler because there's no extra network hop or new service to run; above tens of millions of vectors with high query volume, purpose-built managed stores pull ahead on distributed scaling.

The general decision framework: managed platforms remove undifferentiated heavy lifting — scaling the agent runtime, patching the vector index, building your own MCP gateway — at the cost of a per-call/per-vector bill and some vendor lock-in to that platform's abstractions (its idea of "agent," "memory," "tool"). Self-hosting buys full control over cost structure at scale, portability across model providers, and the ability to run inside your own network boundary for compliance — at the cost of owning the operational burden yourself. Teams commonly land on a hybrid: a self-hosted or framework-native agent runtime (so the reasoning loop and tool logic stay portable across model providers) paired with a managed vector store and managed model inference, since those are the components with the least differentiating value to build yourself.

```mermaid
flowchart LR
    subgraph Decision
        Q1{Predictable, low-differentiation<br/>infra work?}
    end
    Q1 -- yes --> M[Buy managed:<br/>Bedrock AgentCore /<br/>Foundry Agent Service /<br/>Gemini Enterprise /<br/>managed vector DB]
    Q1 -- no, need portability<br/>or tight cost control at scale --> S[Self-host:<br/>own agent runtime + pgvector /<br/>OSS orchestration]
    M --> T1[Trade-off: per-call cost,<br/>platform lock-in, less control]
    S --> T2[Trade-off: ops burden,<br/>slower to stand up,<br/>full control + portability]
```

## Sources & further reading

- [Model Context Protocol — Architecture overview](https://modelcontextprotocol.io/docs/learn/architecture) — the official client/server/transport model for MCP tool servers
- [Anthropic: Introducing the Model Context Protocol](https://www.anthropic.com/news/model-context-protocol) — the original announcement and motivation for MCP as a standard tool-integration layer
- [Martin Fowler: Microservices](https://martinfowler.com/articles/microservices.html) — the foundational description of microservice boundaries and trade-offs this chapter applies to agent systems
- [Amazon Bedrock AgentCore documentation](https://docs.aws.amazon.com/bedrock-agentcore/) — the current AWS managed agent runtime (Runtime, Memory, Gateway, Identity, Code Interpreter)
- [AWS Prescriptive Guidance: Amazon Bedrock Agents](https://docs.aws.amazon.com/prescriptive-guidance/latest/agentic-ai-frameworks/bedrock-agents.html) — architectural guidance on Bedrock's agent offerings
- [AWS Prescriptive Guidance: Event-driven architecture — the backbone of serverless AI](https://docs.aws.amazon.com/prescriptive-guidance/latest/agentic-ai-serverless/event-driven-architecture.html) — EventBridge/SQS patterns applied specifically to agentic workloads
- [Microsoft Foundry Agent Service — overview](https://learn.microsoft.com/en-us/azure/ai-foundry/agents/overview) — prompt agents vs. hosted agents, tool catalog, and MCP server support
- [Google Cloud: Gemini Enterprise Agent Platform overview](https://docs.cloud.google.com/gemini-enterprise-agent-platform/overview) — the 2026 rebrand of Vertex AI Agent Builder, including Agent Engine and Agent Development Kit
- [Google Cloud: Vertex AI Agent Builder documentation](https://docs.cloud.google.com/agent-builder) — the underlying developer docs (Agent Engine, ADK, Agent Garden, RAG Engine) referenced by the platform above

## Hands-on project idea

Design (and diagram, no need to fully implement) an incident-response agent system with these pieces: an event source (a monitoring tool publishing "alert fired" events), an event bus routing alerts to a triage-agent queue, a triage agent that reasons about severity and calls an MCP server exposing three tools (`query_logs`, `page_oncall`, `create_incident_ticket`), and a vector store holding past incident postmortems for retrieval. Write the OpenAPI/JSON-Schema-style contract for one tool (e.g., `page_oncall`) with model-readable error responses. Then write a one-page decision memo: which pieces would you self-host vs. buy (e.g., managed vector DB vs. pgvector, a self-built MCP server vs. a managed agent platform's built-in gateway), and justify each choice against your team's actual scale and ops capacity rather than defaulting to "buy everything" or "build everything."
