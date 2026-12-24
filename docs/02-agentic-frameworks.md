---
description: "LangGraph, LangChain, CrewAI, AutoGen, Google ADK and n8n compared for developers: how each one models an agent, with code and a side-by-side view."
---

# Agentic Frameworks: LangGraph, LangChain, AutoGen, CrewAI, Google ADK, and n8n

## Overview

Once you understand the underlying concepts — planning, memory, uncertainty, multi-agent coordination — you still need something to actually run an agent: a loop that calls the LLM, executes tools, manages state across steps, and (for multi-agent systems) routes messages between agents. That's what agentic frameworks provide. They differ enormously in philosophy: some are low-level graph orchestrators that give you full control over state and control flow (LangGraph), some are high-level "batteries included" libraries for the common cases (LangChain, CrewAI), some model agent collaboration as a literal conversation (AutoGen), some are opinionated enterprise SDKs from a specific model vendor (Google ADK), and some are visual, low-code automation platforms with an AI node bolted on (n8n). An Agentic AI Engineer needs to know which tool fits which job — reaching for a heavyweight graph orchestrator to automate a Slack notification is as wrong as reaching for a no-code tool to build a stateful, auditable multi-agent research pipeline. This chapter maps the landscape as it stands in 2026, after a wave of framework consolidation (LangChain/LangGraph both reached 1.0 in October 2025; Microsoft placed AutoGen into maintenance mode in favor of the unified Microsoft Agent Framework), and walks through building a basic agent in the frameworks you're most likely to be asked about.

## Prerequisites

These chapters stand on their own. Read the matching foundations doc only if the
topic below is unfamiliar — they are reference, not a gate.

- [Python for AI Engineering](./foundations/F01-python-for-ai-engineering.md) — if decorators, `async`/`await`, or Pydantic schemas are unfamiliar — every framework here leans on all three.

## What you'll be able to do after this chapter

- Explain what problem each of LangGraph, LangChain, AutoGen, CrewAI, Google ADK, and n8n solves, and pick the right one for a given project's constraints (control vs. speed, code-first vs. low-code, single-agent vs. multi-agent).
- Build and run a basic tool-using agent in LangGraph using the `StateGraph` API.
- Build and run a basic multi-agent crew in CrewAI using `Agent`, `Task`, and `Crew`.
- Read AutoGen's `AgentChat` code and Google ADK's `LlmAgent` code well enough to extend an existing example.
- Wire up a simple AI Agent node workflow in n8n and know when a low-code tool is the right call instead of writing Python.
- Explain the current (2025–2026) consolidation in this space: LangChain 1.0/LangGraph 1.0, and Microsoft's AutoGen → Microsoft Agent Framework migration — so you don't propose building new production work on a framework that's now in maintenance mode.

---

## 1. The landscape: orchestration philosophies

Before the tools, the taxonomy. Every agentic framework picks a point on two axes: **how much control flow you write explicitly** (a hand-drawn graph vs. an implicit conversation vs. no code at all), and **what unit of work it's built around** (a single agent's tool loop vs. a team of agents vs. a visual workflow).

| Framework | Orchestration style | Primary unit | Code-first? |
|---|---|---|---|
| LangGraph | Explicit graph (nodes/edges), stateful | Node = agent step or tool call | Yes |
| LangChain | High-level agent/chain abstractions | Single agent + tools | Yes |
| AutoGen (AgentChat) | Conversational — agents exchange messages | Conversable agent | Yes |
| CrewAI | Role-based crew, sequential/hierarchical process | Agent + Task | Yes |
| Google ADK | Hierarchical agent composition + workflow agents | LlmAgent / WorkflowAgent | Yes |
| n8n | Visual workflow graph with an AI Agent node | Workflow node | No (low-code) |

```mermaid
flowchart TD
    Q{What are you building?} --> A{Need full control over<br/>state, branching, retries?}
    A -->|yes| LG[LangGraph:<br/>explicit stateful graph]
    A -->|no, want speed| B{Single agent or<br/>a team of agents?}
    B -->|single agent, standard patterns| LC[LangChain create_agent]
    B -->|team with roles/tasks| CR[CrewAI]
    B -->|team as free-form conversation| AG[AutoGen AgentChat]
    Q --> C{Building on Google's<br/>Gemini/Vertex stack?}
    C -->|yes| ADK[Google ADK]
    Q --> D{Non-engineers need to<br/>build/maintain workflows,<br/>heavy on SaaS integrations?}
    D -->|yes| N8N[n8n AI Agent node]
```

---

## 2. LangGraph — graph-based orchestration (Intermediate → Advanced)

### 2.1 What it's for

LangGraph is a **low-level orchestration framework for stateful, long-running agents**, built by the LangChain team. Instead of hiding control flow behind an opaque "agent loop," you define your agent explicitly as a graph: nodes are functions (an LLM call, a tool call, a human-approval step), edges determine what runs next, and a shared `State` object flows through every node. This buys you things a hidden loop can't: **cycles** (an agent can retry or loop back, not just move forward through a DAG), **persistence/checkpointing** (pause a multi-step agent, resume it hours later, or replay from any point for debugging), and **human-in-the-loop interrupts** (stop before a sensitive tool call and wait for approval). This is why LangGraph is the framework of choice for production agents that need to be auditable and resumable, not just "run once and hope."

As of late 2025, both **LangChain 1.0** and **LangGraph 1.0** reached general availability, and their docs were consolidated into a single site (`docs.langchain.com`). The two libraries now play complementary roles: LangChain provides the high-level agent-building primitives (prompt templates, the `create_agent` function, tool-calling helpers), while LangGraph provides the durable, stateful orchestration layer underneath — LangChain's own agents are, under the hood, compiled into a LangGraph graph.

### 2.2 Building a basic agent

```python
from langchain.tools import tool
from langchain.chat_models import init_chat_model
from langgraph.graph import StateGraph, MessagesState, START, END
from langgraph.prebuilt import ToolNode, tools_condition

@tool
def get_weather(city: str) -> str:
    """Look up the current weather for a city."""
    return f"It's 72F and sunny in {city}."

model = init_chat_model("claude-sonnet-5", temperature=0)
tools = [get_weather]
model_with_tools = model.bind_tools(tools)

def call_model(state: MessagesState):
    response = model_with_tools.invoke(state["messages"])
    return {"messages": [response]}

graph = StateGraph(MessagesState)
graph.add_node("agent", call_model)
graph.add_node("tools", ToolNode(tools))

graph.add_edge(START, "agent")
graph.add_conditional_edges("agent", tools_condition)  # routes to "tools" or END
graph.add_edge("tools", "agent")  # after a tool runs, go back to the agent

app = graph.compile()
result = app.invoke({"messages": [{"role": "user", "content": "What's the weather in Austin?"}]})
print(result["messages"][-1].content)
```

The key idea to internalize: `tools_condition` is a **conditional edge** — it inspects the last message for tool calls and routes to `"tools"` if present, or to `END` otherwise. This is the graph-native way of expressing the ReAct loop from Chapter 1 (thought → action → observation → repeat) as explicit, inspectable control flow instead of an implicit `while` loop buried in a library.

### 2.3 Multi-agent orchestration in LangGraph

For multi-agent systems, LangGraph supports a **supervisor pattern**: a top-level graph node (the supervisor) decides which specialized sub-agent (itself a compiled graph or a node) to invoke next, based on the shared state. The official `langgraph-supervisor` package packages this pattern so you don't hand-roll the routing logic.

```mermaid
flowchart TD
    START([START]) --> Agent[agent node: LLM call]
    Agent -->|tool_calls present| Tools[tools node: ToolNode]
    Agent -->|no tool_calls| END([END])
    Tools --> Agent
```

### 2.4 When to reach for it

Use LangGraph when you need durability (checkpointed state across a long-running process), explicit human-in-the-loop gates, or fine-grained control over branching/looping that a higher-level framework would fight you on. The cost is verbosity — you're writing the state machine, not getting one handed to you.

---

## 3. LangChain — the high-level agent layer

LangChain sits one level up: it's the library most engineers reach for first, providing prompt templates, output parsers, retriever abstractions (for RAG), and — since the 1.0 release — a unified `create_agent` primitive that builds a standard tool-calling agent without you writing a graph by hand.

```python
from langchain.chat_models import init_chat_model
from langchain.agents import create_agent
from langchain.tools import tool

@tool
def search_docs(query: str) -> str:
    """Search internal documentation for a query."""
    return f"Top result for '{query}': ..."

agent = create_agent(
    model=init_chat_model("claude-sonnet-5"),
    tools=[search_docs],
    system_prompt="You are a helpful internal docs assistant.",
)
result = agent.invoke({"messages": [{"role": "user", "content": "How do I rotate API keys?"}]})
```

Under the hood, `create_agent` compiles to a LangGraph graph nearly identical to the one you wrote by hand in section 2.2 — which is the point: reach for LangChain's `create_agent` for the 80% case, and drop down to raw LangGraph when you need custom branching, persistence, or interrupts that the high-level API doesn't expose.

---

## 4. CrewAI — role-based multi-agent crews (Intermediate → Advanced)

### 4.1 What it's for

CrewAI is a framework purpose-built around **role-playing, collaborative multi-agent teams**. Instead of thinking in graphs or conversations, you think in organizational terms: an **Agent** has a role, a goal, and a backstory (which shapes its system prompt and behavior); a **Task** is a unit of work with a description and an expected output, assigned to an agent; a **Crew** is the collection of agents and tasks, executed either **sequentially** (task N's output feeds task N+1) or via a **hierarchical process** (a manager agent delegates and reviews, mirroring the supervisor pattern from section 4.2 of Chapter 1). CrewAI's newer **Flows** feature adds explicit, code-level control over state and execution order around crews — a flow can call a crew as one step in a larger deterministic pipeline, which is CrewAI's answer to needing more control than a pure role-based crew gives you.

### 4.2 Building a basic crew

```python
from crewai import Agent, Task, Crew, Process

researcher = Agent(
    role="Senior Research Analyst",
    goal="Find accurate, up-to-date information on {topic}",
    backstory="You are a meticulous analyst who always cites sources.",
    verbose=True,
)

writer = Agent(
    role="Technical Writer",
    goal="Turn research findings into a clear, well-structured brief",
    backstory="You write concisely for engineering audiences.",
    verbose=True,
)

research_task = Task(
    description="Research the current state of {topic} and list key findings with sources.",
    expected_output="A bullet list of findings, each with a source.",
    agent=researcher,
)

writing_task = Task(
    description="Write a 300-word brief based on the research findings.",
    expected_output="A markdown brief with a title and short sections.",
    agent=writer,
    context=[research_task],  # writer sees the researcher's output
)

crew = Crew(
    agents=[researcher, writer],
    tasks=[research_task, writing_task],
    process=Process.sequential,
    verbose=True,
)

result = crew.kickoff(inputs={"topic": "agentic AI framework consolidation in 2026"})
print(result)
```

This is the classic `Agent`/`Task`/`Crew` API and is still the core documented interface. CrewAI's CLI scaffolding (`crewai create crew`) now also generates a config-driven project layout (YAML/JSONC agent and task definitions loaded via a `@CrewBase`-decorated class), which is worth knowing if you land in a codebase using it — but the underlying concepts (role, goal, backstory, task, expected output, process) are identical either way.

### 4.3 Sequential vs. hierarchical process

```mermaid
sequenceDiagram
    participant U as User (kickoff)
    participant Cr as Crew
    participant R as Researcher Agent
    participant W as Writer Agent

    U->>Cr: kickoff(inputs={topic})
    Cr->>R: research_task
    R-->>Cr: findings + sources
    Cr->>W: writing_task (context = findings)
    W-->>Cr: final brief
    Cr-->>U: result
```

Switching `process=Process.sequential` to `Process.hierarchical` inserts a manager agent above researcher/writer that plans task order and reviews outputs before returning — the same supervisor topology discussed in Chapter 1, section 4.2, just expressed through CrewAI's configuration rather than hand-written graph edges.

### 4.4 When to reach for it

CrewAI's strength is how quickly a role-based mental model gets a working multi-agent prototype running — you describe a team the way you'd describe it to a new hire, not as a state machine. The trade-off is less fine-grained control over exact execution order and retries compared to LangGraph; CrewAI's Flows exist specifically to claw that control back for production use cases.

::: tip
Prototype with a plain `Crew` first — it's the fastest way to validate that a role-based decomposition even makes sense for your task. Reach for `Flows` only once you need deterministic ordering, explicit state, or to call a crew as a single step inside a larger pipeline; don't reach for the heavier abstraction before you need it.
:::

---

## 5. AutoGen — conversational multi-agent systems, and its 2026 successor

### 5.1 What it is (and its current status)

AutoGen, from Microsoft Research, pioneered modeling multi-agent collaboration as a **literal conversation**: agents are "conversable" objects that send and receive messages, and a `GroupChat` manages turn-taking among several agents (e.g., a coder agent, a code-executor agent, and a critic agent, talking to each other until a task is solved). AutoGen v0.4 rewrote this on an asynchronous, event-driven core (three layers: `core`, `AgentChat`, and `extensions`) for better scalability than the original v0.2 API.

**Important 2025–2026 development:** Microsoft has since merged AutoGen and Semantic Kernel into a single, unified **Microsoft Agent Framework**, which reached 1.0 (production-ready, stable APIs, long-term support) on **April 3, 2026**. As part of that consolidation, both AutoGen and Semantic Kernel were placed into **maintenance mode** — the AutoGen repo's own README now states it plainly: "AutoGen is now in maintenance mode. It will not receive new features or enhancements and is community managed going forward," directing new users to Agent Framework. If you're starting a new production project on Microsoft's stack today, evaluate Microsoft Agent Framework first; AutoGen remains valuable to know because its conversational-agent concepts (and a large body of existing code and tutorials) carried over directly into the new framework.

::: warning
Don't start a new production build on AutoGen or Semantic Kernel in 2026 — both are in maintenance mode (bug/security fixes only, no new features). Microsoft Agent Framework is the direct successor, built by the same teams, and is where new capabilities land.
:::

### 5.2 A basic AgentChat example

```python
import asyncio
from autogen_agentchat.agents import AssistantAgent
from autogen_agentchat.messages import TextMessage
from autogen_core import CancellationToken
from autogen_ext.models.openai import OpenAIChatCompletionClient

async def main() -> None:
    model_client = OpenAIChatCompletionClient(model="gpt-4o", temperature=0)

    assistant = AssistantAgent(
        name="assistant",
        system_message="You are a helpful assistant.",
        model_client=model_client,
    )

    response = await assistant.on_messages(
        [TextMessage(content="Summarize the tradeoffs of hierarchical vs peer-to-peer agents.", source="user")],
        CancellationToken(),
    )
    print(response.chat_message.content)
    await model_client.close()

asyncio.run(main())
```

Note the shape: agents are **async** and message-passing native (`on_messages`), reflecting the event-driven core — a different mental model from LangGraph's synchronous node-and-edge graph, even though both are ultimately implementing the same ReAct-style loop underneath.

---

## 6. Google ADK — Agent Development Kit

### 6.1 What it's for

The **Agent Development Kit (ADK)** is Google's open-source, code-first toolkit for building, evaluating, and deploying agents, with first-class support for Gemini and Vertex AI (though it is model-agnostic and multi-language — Python, Go, Java, Kotlin, TypeScript). Its core abstraction is the `LlmAgent` (aliased as `Agent`): you declare a model, an instruction (system prompt), and a list of tools (plain Python functions), and ADK handles the tool-calling loop. What differentiates ADK from LangGraph/CrewAI is its built-in **workflow agents** — `SequentialAgent`, `ParallelAgent`, and `LoopAgent` — which let you compose deterministic control flow *around* LLM agents without hand-rolling a graph, plus a bundled evaluation framework and a local dev UI for interactive debugging.

### 6.2 A basic ADK agent

```python
from google.adk.agents.llm_agent import Agent

def get_current_time(city: str) -> dict:
    """Returns the current time in a specified city."""
    return {"status": "success", "city": city, "time": "10:30 AM"}

root_agent = Agent(
    model="gemini-flash-latest",
    name="root_agent",
    description="Tells the current time in a specified city.",
    instruction="You are a helpful assistant that tells the current time in cities.",
    tools=[get_current_time],
)
```

Install with `pip install google-adk` (Python 3.10+); run locally with the ADK CLI's dev UI to interactively trace tool calls and reasoning. For multi-agent composition, ADK lets you nest agents as sub-agents of a parent `LlmAgent` or wire them into a `SequentialAgent`/`ParallelAgent` for explicit ordering — conceptually similar to LangGraph's subgraphs, but expressed as agent composition rather than graph nodes.

### 6.3 When to reach for it

Choose ADK when you're building on Google's model/infra stack and want built-in evaluation tooling and a dev UI out of the box; its workflow agents are a good middle ground between CrewAI's role-based simplicity and LangGraph's full graph control.

---

## 7. n8n — low-code automation with an AI Agent node

### 7.1 What it's for

n8n is a **visual, low-code workflow automation platform** (self-hosted or cloud) with over 400 integrations to SaaS tools, databases, and APIs. Its **AI Agent node** lets you drop LLM-driven reasoning into an otherwise-visual workflow: the node is configured with a model, a system prompt, and a set of "tool" sub-nodes (each just another n8n node — an HTTP request, a database query, a Slack post — exposed to the agent as a callable tool). Unlike every other framework in this chapter, you are not writing Python; you are wiring boxes together in a canvas, which makes n8n the right choice when the primary audience for the automation is not engineers, or when the value is in the breadth of pre-built SaaS integrations rather than custom orchestration logic.

### 7.2 Building a basic agent workflow

The typical shape of an n8n AI Agent workflow:

1. A **trigger node** (webhook, schedule, or manual) starts the workflow.
2. An **AI Agent node**, configured as a "Tools Agent" (the recommended default), receives the input and is connected to:
   - A **Chat Model** sub-node (e.g., an OpenAI or Anthropic chat model connection).
   - One or more **Tool** sub-nodes — these can be other n8n nodes (an HTTP Request node, a Google Sheets node) exposed as callable tools, or a **Memory** sub-node for conversation history.
3. The agent reasons over the input, calls tools as needed, and outputs a result to the next node in the workflow (e.g., "send the result to Slack").

```mermaid
flowchart LR
    T[Trigger:<br/>webhook / schedule] --> AG[AI Agent node<br/>Tools Agent mode]
    CM[Chat Model sub-node] --- AG
    MEM[Memory sub-node] --- AG
    TL1[Tool: HTTP Request] --- AG
    TL2[Tool: Google Sheets] --- AG
    AG --> OUT[Next node:<br/>Slack / email / DB write]
```

### 7.3 When to reach for it

n8n is the right call for internal automations that mix "boring" deterministic steps (fetch a row, post to Slack) with a handful of LLM-reasoning steps, especially when non-engineers on the team need to read or modify the workflow later. It is the wrong call for a complex, code-reviewable, testable multi-agent system with custom state management — that's LangGraph/CrewAI territory.

---

## 8. Putting it side by side

```mermaid
flowchart TD
    subgraph CodeFirst["Code-first"]
        LG[LangGraph: full graph control]
        LC[LangChain: high-level agent API]
        AG[AutoGen: conversational agents]
        CR[CrewAI: role-based crews]
        ADK[Google ADK: LlmAgent + workflow agents]
    end
    subgraph LowCode["Low-code"]
        N8[n8n: visual workflow + AI Agent node]
    end
    LG -.underlies.-> LC
```

A reasonable default for a new production project in 2026: prototype the agent's reasoning logic quickly in **CrewAI** (or LangChain's `create_agent`) to validate the idea, then migrate to **LangGraph** once you need durable state, human-in-the-loop approval, or complex branching for production. Reach for **Google ADK** if you're already committed to Gemini/Vertex. Reach for **n8n** when the automation is mostly deterministic SaaS glue with a light dusting of LLM reasoning. Know **AutoGen** for its conversational-agent ideas and the substantial amount of existing code built on it, but point new Microsoft-stack projects at **Microsoft Agent Framework** instead.

---

## Sources & further reading

- [LangGraph Quickstart — LangChain Docs](https://docs.langchain.com/oss/python/langgraph/quickstart) — official quickstart showing the Graph API and Functional API for building a basic tool-using agent.
- [LangGraph (GitHub)](https://github.com/langchain-ai/langgraph) — source repo, README covers the durability/persistence/human-in-the-loop feature set.
- [LangGraph Multi-Agent Supervisor reference](https://reference.langchain.com/python/langgraph-supervisor) — API reference for the supervisor package referenced in section 2.3.
- [CrewAI Quickstart](https://docs.crewai.com/en/quickstart) — official quickstart for scaffolding a crew project.
- [CrewAI Agents concept docs](https://docs.crewai.com/en/concepts/agents) — details on the `Agent` class, roles, goals, and backstories used in section 4.2.
- [AutoGen v0.4: Reimagining the foundation of agentic AI — Microsoft Research](https://www.microsoft.com/en-us/research/blog/autogen-v0-4-reimagining-the-foundation-of-agentic-ai-for-scale-extensibility-and-robustness/) — announcement and architecture overview of the async, event-driven v0.4 core.
- [AutoGen Migration Guide (v0.2 → v0.4)](https://microsoft.github.io/autogen/stable/user-guide/agentchat-user-guide/migration-guide.html) — official migration guide with `AssistantAgent`/`on_messages` code used in section 5.2.
- [AutoGen (GitHub)](https://github.com/microsoft/autogen) — the source repo's README is the most direct confirmation of AutoGen's current maintenance-mode status, referenced in section 5.1.
- [Microsoft Agent Framework Overview — Microsoft Learn](https://learn.microsoft.com/en-us/agent-framework/overview/) — the unified successor to AutoGen and Semantic Kernel.
- [Microsoft Agent Framework Version 1.0 — Microsoft Agent Framework blog](https://devblogs.microsoft.com/agent-framework/microsoft-agent-framework-version-1-0/) — the official 1.0/GA announcement, confirming the April 3, 2026 release date cited in section 5.1.
- [Agent Development Kit (ADK) docs](https://adk.dev/) — official ADK documentation home (moved from `google.github.io/adk-docs`).
- [ADK Python quickstart](https://adk.dev/get-started/python/) — install instructions and the `LlmAgent`/`Agent` example used in section 6.2.
- [n8n Docs: Integrate AI into your workflows](https://docs.n8n.io/build/integrate-ai/) — official guide for wiring an AI Agent node with a chat model, tools, and memory into an n8n workflow.
- [n8n AI Agent node reference](https://docs.n8n.io/integrations/builtin/cluster-nodes/root-nodes/n8n-nodes-langchain.agent) — node-level documentation for the Tools Agent configuration described in section 7.2.

## Hands-on project idea

Build the **same small multi-agent task twice** — once in CrewAI, once in LangGraph — and compare:

1. **Task:** a two-agent pipeline that researches a topic (using a web-search tool) and writes a short brief, with a third "critic" step that checks the brief against the research and requests a revision if a claim isn't supported.
2. **In CrewAI:** implement it as a `researcher` + `writer` + `critic` crew with `Process.hierarchical`, letting CrewAI's manager agent handle delegation and revision requests.
3. **In LangGraph:** implement the same pipeline as an explicit `StateGraph` with a conditional edge that routes back to the `writer` node if the `critic` node rejects the draft (a real loop, not just sequential steps) — and add a checkpointer so you can pause after the critic's review and resume later.
4. **Compare:** how many lines of code each took, how each handles the critic's rejection loop, and how you'd add a human-approval step before the final brief is returned in each framework. Write down which one you'd pick for a production version of this pipeline and why — this is the exact judgment call an Agentic AI Engineer is expected to make on the job.
