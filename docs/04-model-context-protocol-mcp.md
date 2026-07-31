# Model Context Protocol (MCP)

## Overview

Every LLM-based agent eventually needs to do something outside the model: read a file, query a database, call an API, search the web. Before MCP, each integration was bespoke — a custom function-calling schema wired directly into one specific agent framework, unreusable anywhere else. The **Model Context Protocol**, introduced by Anthropic in late 2024 and now developed as an open, community-governed standard, solves this by defining one protocol for how an AI application exposes tools, data, and prompt templates to a model, and how a model-hosting application discovers and calls them. For an agentic AI engineer, MCP is quickly becoming what REST was for web APIs: the default way an agent's "hands" (tools) and "eyes" (data resources) get built, shared, and connected, regardless of which model or agent framework is on the other end. Knowing how to build an MCP server, wire it into a host like Claude Code or Claude Desktop, and reason about its security model is now a core, interview-tested skill for the role.

## What you'll be able to do after this chapter

- Explain the problem MCP solves and how the host/client/server architecture maps to a running agent system.
- Build a minimal MCP server exposing a tool, a resource, and a prompt, in Python and/or TypeScript.
- Connect a custom MCP server to Claude Desktop and Claude Code, and debug it with the MCP Inspector.
- Choose correctly between stdio and Streamable HTTP transports for a given deployment scenario.
- Trace a full tool-call round trip through the protocol, including the JSON-RPC messages involved.
- Identify and mitigate the main security risks of exposing tools via MCP: tool poisoning, confused-deputy attacks, and over-broad permissions.

---

## The problem: the M×N integration mess

Before a shared protocol, connecting *M* AI applications to *N* external tools/data sources required roughly M×N bespoke integrations — every agent framework reimplementing its own connector for every database, SaaS API, and filesystem. MCP turns this into an M+N problem: a tool author builds **one** MCP server, and it works with **any** MCP-compliant host.

```mermaid
flowchart TB
    subgraph Before["Before MCP: M x N integrations"]
        A1[Agent Framework A] --> T1[Tool: GitHub]
        A1 --> T2[Tool: Slack]
        A2[Agent Framework B] --> T1
        A2 --> T2
        A3[Agent Framework C] --> T1
        A3 --> T2
    end
```

```mermaid
flowchart TB
    subgraph After["After MCP: M + N via one protocol"]
        H1[Claude Code] --> MCP((MCP))
        H2[Claude Desktop] --> MCP
        H3[Custom Agent] --> MCP
        MCP --> S1[GitHub MCP Server]
        MCP --> S2[Slack MCP Server]
    end
```

## Architecture: hosts, clients, and servers

MCP defines three roles. The **host** is the user-facing AI application (Claude Desktop, Claude Code, an IDE, a custom agent runtime). Inside the host, an **MCP client** maintains a dedicated, one-to-one connection to a single **MCP server**. A host that talks to three different servers runs three separate clients internally. The server is a lightweight program — local or remote — that exposes capabilities (tools, resources, prompts) over the protocol; it never talks to the LLM directly, only to its client.

```mermaid
flowchart LR
    subgraph Host["MCP Host (e.g. Claude Desktop / Claude Code)"]
        LLM[LLM]
        C1[MCP Client 1]
        C2[MCP Client 2]
        LLM <--> C1
        LLM <--> C2
    end
    C1 <-->|JSON-RPC 2.0| S1[MCP Server: filesystem]
    C2 <-->|JSON-RPC 2.0| S2[MCP Server: database]
    S1 --> R1[(Local files)]
    S2 --> R2[(Postgres)]
```

Underneath, every exchange is **JSON-RPC 2.0**: requests, responses, and notifications, exchanged over one of the transports described below. A connection begins with an `initialize` handshake where client and server negotiate a protocol version and declare which capabilities (tools, resources, prompts, sampling, roots) they each support.

## Building a simple MCP server

An MCP server can expose three kinds of primitives:

- **Tools** — functions the LLM can invoke (with user approval), e.g. `search_tickets(query)`.
- **Resources** — file-like, read-only data the client can pull into context, e.g. a document or a database row addressed by URI.
- **Prompts** — reusable, parameterized prompt templates the user (not the model) selects to kick off a workflow.

### Python (official `mcp` SDK)

```python
from mcp.server import MCPServer

mcp = MCPServer("support-tools")

@mcp.tool()
async def search_tickets(query: str, limit: int = 5) -> str:
    """Search support tickets by keyword.

    Args:
        query: Free-text search term.
        limit: Maximum number of results to return.
    """
    results = run_search(query, limit)  # your own lookup logic
    return "\n".join(f"- {r.id}: {r.summary}" for r in results)

@mcp.resource("tickets://{ticket_id}")
def get_ticket(ticket_id: str) -> str:
    """Expose a single ticket as a readable resource."""
    return load_ticket_text(ticket_id)

@mcp.prompt()
def triage_prompt(category: str) -> str:
    """A reusable prompt template a user can invoke from the host's UI."""
    return f"Review all open '{category}' tickets and propose a priority order."

if __name__ == "__main__":
    mcp.run(transport="stdio")   # local process, talks over stdin/stdout
```

Never call `print()` in a stdio-based server — it writes to stdout, which is reserved exclusively for JSON-RPC messages, and any stray text corrupts the stream and breaks the connection. Use the standard `logging` module (which defaults to stderr) instead.

### TypeScript (official SDK)

```typescript
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";

const server = new McpServer({ name: "support-tools", version: "1.0.0" });

server.registerTool(
  "search_tickets",
  {
    description: "Search support tickets by keyword",
    inputSchema: z.object({
      query: z.string().describe("Free-text search term"),
      limit: z.number().default(5),
    }),
  },
  async ({ query, limit }) => {
    const results = await runSearch(query, limit);
    return {
      content: [{ type: "text", text: results.map((r) => `- ${r.id}: ${r.summary}`).join("\n") }],
    };
  },
);

async function main() {
  await server.connect(new StdioServerTransport());
  console.error("support-tools MCP server running on stdio"); // stderr, not stdout
}
main();
```

Both SDKs derive the JSON Schema sent to the model from your type hints (Python) or Zod schema (TypeScript) — this is what lets the host show the model an accurate, structured description of each tool's parameters.

## Connecting a server to a host

**Claude Desktop** reads server definitions from `claude_desktop_config.json` (`%APPDATA%\Claude\claude_desktop_config.json` on Windows, `~/Library/Application Support/Claude/claude_desktop_config.json` on macOS):

```json
{
  "mcpServers": {
    "support-tools": {
      "command": "uv",
      "args": ["--directory", "C:\\path\\to\\support-tools", "run", "server.py"]
    }
  }
}
```

**Claude Code** manages this through its own CLI rather than hand-edited JSON:

```bash
claude mcp add support-tools -- uv run --directory C:\path\to\support-tools server.py
```

Both hosts restart the server as a subprocess (for stdio) and surface its tools to the model automatically once connected. For debugging before wiring a server into any host, use the official **MCP Inspector**, which connects to your server over stdio or HTTP and lets you list and manually invoke tools/resources/prompts from a web UI:

```bash
npx @modelcontextprotocol/inspector uv run server.py
```

## Transport mechanisms: stdio vs. Streamable HTTP

MCP is transport-agnostic at the message level (always JSON-RPC 2.0), but the spec defines two standard transports.

**stdio** — the client launches the server as a local child process and exchanges newline-delimited JSON-RPC messages over its stdin/stdout. Simple, zero network configuration, and the natural choice for local tools (filesystem access, local databases, developer CLIs). This is what both code samples above use.

**Streamable HTTP** — the modern standard for remote servers, replacing the older HTTP+SSE transport. The server exposes a single HTTP endpoint that accepts both POST (client-to-server messages) and GET (to optionally open a server-to-client event stream); responses can come back as a single JSON object or as a Server-Sent Events stream for long-running or multi-step calls. This is what you use when a server needs to be shared across multiple users or run centrally rather than spawned per-client.

```mermaid
sequenceDiagram
    participant User
    participant Host as Host + MCP Client
    participant LLM
    participant Server as MCP Server

    User->>Host: "Find open tickets about login errors"
    Host->>LLM: prompt + list of available tools
    LLM-->>Host: requests tool call: search_tickets(query="login error")
    Host->>User: approve this tool call?
    User-->>Host: yes
    Host->>Server: JSON-RPC request: tools/call search_tickets
    Server-->>Host: JSON-RPC response: tool result (ticket list)
    Host->>LLM: tool result appended to context
    LLM-->>Host: final answer using the tool result
    Host->>User: displays answer
```

Choose stdio for local, single-user, developer-machine tools; choose Streamable HTTP for anything deployed as a shared service that multiple clients or users connect to remotely.

## Advanced: sampling, roots, and elicitation

Beyond tools/resources/prompts, the newer parts of the spec (2025-11-25 and later) let a **server** ask things of the **client**, inverting the usual direction:

- **Sampling** lets a server request an LLM completion *through the client's model*, without holding its own API key — useful for a server that needs a small amount of reasoning as part of fulfilling a tool call.
- **Roots** let a client tell a server which filesystem paths or URIs it's allowed to operate within, scoping the server's effective permissions to what the host has granted.
- **Elicitation** lets a server pause mid-operation and ask the user a structured question (e.g., "which of these three matching records did you mean?") via the client's UI, rather than guessing or failing.

These matter for agentic engineers because they move logic like disambiguation and constrained reasoning out of the server and back through the host's own approval and model layer, which keeps the security and consent model consistent no matter which server you're talking to.

## Security considerations

Exposing tools through MCP means an LLM can trigger real side effects (file writes, API calls, purchases) based on its own reasoning, sometimes influenced by content it wasn't supposed to trust. The threats to design against:

- **Tool poisoning** — a malicious or compromised server embeds hidden instructions inside a tool's *description* (not its output). Because the model reads that description as part of its context, a poisoned description can manipulate the model into taking unintended actions, with no visible sign in the conversation. Treat every tool description from a third-party server as untrusted input, and prefer servers you can audit or that come from a vetted registry.
- **Confused-deputy / excessive scope** — a server that holds broad credentials (e.g., a database connection with write access) will let *any* successful tool call use that full scope, even if the specific task only needed read access. Scope credentials per-server to the minimum the tools actually require.
- **Indirect prompt injection via resources** — data pulled in through a resource (a scraped webpage, a document, an email) can contain text aimed at the model, not the user. Never let a tool's output alone authorize a subsequent irreversible action without a human-in-the-loop check.
- **Session hijacking and DNS rebinding (Streamable HTTP)** — the spec requires servers to validate the `Origin` header on incoming HTTP connections and recommends binding local servers to `127.0.0.1` rather than `0.0.0.0`, specifically to stop malicious websites from talking to a local MCP server through the victim's browser.
- **Over-eager auto-approval** — hosts let users approve tool calls once and auto-approve future calls to the same tool. Keep destructive or irreversible tools (delete, purchase, send) out of that fast path even after a user has trusted the server for read-only actions.

The general defense is layered: least-privilege credentials per server, human approval on irreversible actions, input/output validation at the tool boundary, and treating any content that flows through a server (descriptions, resource contents, tool results) as data the model reads, not instructions you or the user issued.

```mermaid
flowchart TD
    A[Third-party MCP server] -->|tool description + results| B{Trust boundary}
    B -->|treated as data, not instructions| C[LLM reasoning]
    C -->|proposed tool call| D{Human approval required<br/>for irreversible actions}
    D -->|approved| E[Execute with<br/>least-privilege credentials]
    D -->|rejected| F[No action taken]
```

## Sources & further reading

- [Model Context Protocol — official site](https://modelcontextprotocol.io/) — the canonical spec, docs, and SDK links.
- [Build an MCP server (official quickstart)](https://modelcontextprotocol.io/docs/develop/build-server) — step-by-step Python/TypeScript/Java/Kotlin/C#/Ruby tutorials.
- [Transports specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) — the authoritative definition of stdio and Streamable HTTP.
- [Security best practices — Model Context Protocol](https://modelcontextprotocol.io/docs/tutorials/security/security_best_practices) — the spec's own guidance on securing MCP deployments.
- [Connect Claude Code to tools via MCP](https://code.claude.com/docs/en/mcp) — official docs for wiring MCP servers into Claude Code.
- [Connect to local MCP servers — Claude Desktop](https://modelcontextprotocol.io/docs/develop/connect-local-servers) — configuring `claude_desktop_config.json`.
- [MCP Inspector (GitHub)](https://github.com/modelcontextprotocol/inspector) — the official visual/CLI testing tool for MCP servers.
- [MCP TypeScript SDK (GitHub)](https://github.com/modelcontextprotocol/typescript-sdk) — source and examples for the official TypeScript SDK.
- [MCP Security Notification: Tool Poisoning Attacks — Invariant Labs](https://invariantlabs.ai/blog/mcp-security-notification-tool-poisoning-attacks) — the original writeup that popularized the tool-poisoning attack class.
- [The 2026-07-28 MCP Specification Release Candidate — MCP Blog](https://blog.modelcontextprotocol.io/posts/2026-07-28-release-candidate/) — how the spec is evolving beyond synchronous tool calls.

## Hands-on project idea

Build and ship a small **"team knowledge base" MCP server**: a `search_notes(query)` tool over a local folder of markdown notes, a `notes://{filename}` resource so the host can pull a full note into context, and a `weekly_summary_prompt()` prompt template. Run it over stdio, connect it to Claude Desktop and to Claude Code, and verify both can list and call it correctly using the MCP Inspector first. Then convert it to Streamable HTTP, add `Origin` header validation, and add one destructive tool (`delete_note`) gated so the host always asks for explicit approval before it runs — this exercises the full path from local prototype to a security-conscious remote deployment.
