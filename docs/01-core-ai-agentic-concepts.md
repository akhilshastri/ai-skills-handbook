---
description: "The AI concepts beneath LLM agents: knowledge representation, automated planning, decisions under uncertainty, and multi-agent coordination, with diagrams."
---

# Core AI Concepts Underlying Agentic Systems

## Overview

An "agent" built on top of an LLM is not a new invention wrapped in a chat interface — it is a thin, very capable reasoning engine bolted onto a set of much older AI concepts: how to represent what the world looks like, how to decide what to do next, how to act when the outcome of an action is uncertain, and how to coordinate when there is more than one decision-maker. Frameworks like LangGraph, CrewAI, and Google's ADK (covered in the next chapter) give you the plumbing — state machines, message buses, tool-calling loops — but the plumbing only produces good behavior if you understand the concepts it is implementing. An Agentic AI Engineer who only knows "call `.invoke()` and hope" will build agents that loop forever, hallucinate plans that ignore preconditions, or silently make bad decisions under uncertainty. This chapter builds the conceptual foundation — knowledge representation, automated planning, decision-making under uncertainty, and multi-agent systems — that explains *why* agent frameworks are shaped the way they are, and gives you the vocabulary to reason about failure modes and design trade-offs rather than just copying framework examples.

## Prerequisites

These chapters stand on their own. Read the matching foundations doc only if the
topic below is unfamiliar — they are reference, not a gate.

- [Inside the Model](./foundations/F03-inside-the-model.md) — if you have never seen what attention and sampling actually compute.
- [Embeddings & Vector Indexes](./foundations/F04-embeddings-and-vector-indexes.md) — for the vector-space intuition behind the knowledge-representation section.

## What you'll be able to do after this chapter

- Choose an appropriate knowledge representation (vector store, knowledge graph, symbolic rules, or a hybrid) for a given agent's memory and grounding needs, and explain the trade-offs.
- Distinguish classical automated planning (PDDL/STRIPS-style, search-based) from LLM-driven planning (ReAct, plan-and-execute), and know when each is appropriate.
- Model an agent's action-selection problem as an MDP or POMDP, and explain why this matters for tool-calling agents operating on incomplete information.
- Apply core decision-theoretic tools — expected utility, exploration/exploitation, and confidence calibration — to keep an agent from acting overconfidently on bad information.
- Design a multi-agent system's topology (hierarchical/supervisor, peer-to-peer, market-based) and reason about coordination, communication, and failure isolation.
- Read a research paper or framework doc about "planning," "memory," or "orchestration" and map its terminology back to these foundational concepts.

---

## 1. Knowledge Representation

### 1.1 Why agents need an explicit representation of "what is true"

An LLM's parametric knowledge (what it learned during pretraining) is static, unversioned, and impossible to audit. Any agent that needs to act on current, private, or verifiable facts needs an **external, explicit knowledge representation** it can query, update, and cite. The choice of representation shapes what the agent can reason about and how it fails.

The three representations you'll meet in production agent systems:

- **Vector embeddings (semantic/sub-symbolic).** Text chunks are embedded into a high-dimensional space; retrieval is nearest-neighbor search. Cheap to build, good at fuzzy semantic match, but has no notion of entities, relationships, or logical consistency — it can retrieve two contradictory chunks with equal confidence.
- **Knowledge graphs (symbolic, relational).** Facts are stored as `(entity, relation, entity)` triples (e.g., `(Acme Corp, headquartered_in, Austin)`). This supports multi-hop reasoning ("find all vendors of companies headquartered within 50 miles of our office") that pure vector search cannot do reliably, and it's auditable — you can point at the exact triple an answer came from.
- **Structured/symbolic rules (logic-based).** Explicit if-then rules or ontologies (OWL, RDF Schema) encode domain constraints an LLM should never violate ("a refund cannot exceed the original order total"). These are rigid but give you hard guarantees vector search can't.

Most production agents in 2025–2026 use a **hybrid**: vector search for fuzzy recall over unstructured documents (classic RAG), a knowledge graph for entity-relationship precision and multi-hop queries (GraphRAG), and a thin rules layer for hard business constraints the agent must never break. This is an active research area — recent work on agentic GraphRAG (e.g., multi-agent collaboration frameworks for open-world KG retrieval, and reinforcement-learning-driven graph traversal in systems like Graph-R1) treats "which subgraph to retrieve" itself as a decision the agent makes, blurring the line between retrieval and planning.

```python
# A minimal hybrid lookup: try the knowledge graph for relational
# questions, fall back to vector search for open-ended ones.
def answer_with_hybrid_kg(query: str, kg_client, vector_store):
    entities = extract_entities(query)  # NER / LLM-based extraction
    if entities:
        triples = kg_client.get_relations(entities, max_hops=2)
        if triples:
            return synthesize_answer(query, context=triples)

    # Fall back: no clean entity match, do semantic retrieval
    docs = vector_store.similarity_search(query, k=5)
    return synthesize_answer(query, context=docs)
```

### 1.2 Memory as a special case of knowledge representation

Agent "memory" is knowledge representation applied to the agent's own history rather than external documents. Distinguish:

- **Short-term / working memory** — the current conversation or task's message history, usually just the context window.
- **Episodic memory** — a log of past tasks/episodes the agent can retrieve ("last time I processed a refund for this customer, what happened?").
- **Semantic memory** — distilled facts learned across episodes (a user's preferences, a codebase's conventions), typically stored back into a vector store or KG.

Treat memory writes as a knowledge-representation design decision, not an afterthought: decide what gets summarized vs. stored verbatim, and give the agent an explicit tool to write/update memory rather than relying on implicit context accumulation, which degrades as context windows fill up.

::: tip
Give the agent an explicit `write_memory` / `update_memory` tool call, not an implicit "everything stays in context forever" policy. Implicit accumulation is what causes an agent to still be reasoning about a stale fact from 50 turns ago.
:::

```mermaid
flowchart LR
    Q[Incoming query] --> NER[Entity/intent extraction]
    NER -->|entities found| KG[(Knowledge graph<br/>multi-hop triples)]
    NER -->|no clean entities| VS[(Vector store<br/>semantic search)]
    KG --> SYN[Synthesize answer<br/>with citations]
    VS --> SYN
    SYN --> RULES{Violates a<br/>hard rule?}
    RULES -->|yes| BLOCK[Reject / escalate to human]
    RULES -->|no| OUT[Return answer to agent]
```

---

## 2. Automated Planning

### 2.1 Classical planning: the pre-LLM baseline

Before LLMs, "planning" meant search over a formally defined state space. **STRIPS** (Stanford Research Institute Problem Solver) and its modern standardized descendant **PDDL** (Planning Domain Definition Language) represent a planning problem as:

- A set of **states** (facts that are true or false).
- A set of **actions**, each with **preconditions** (what must be true to apply the action) and **effects** (what becomes true/false after).
- An **initial state** and a **goal condition**.

A planner (e.g., Fast Downward, an A*-based or heuristic search planner) then searches for a sequence of actions from the initial state to a state satisfying the goal. This is exhaustively correct but requires the entire domain to be modeled formally in advance — it doesn't understand natural language and can't handle a domain you forgot to specify.

```lisp
; Simplified PDDL action definition: an agent can only "ship-order"
; if the order is packed and payment has cleared.
(:action ship-order
  :parameters (?o - order)
  :precondition (and (packed ?o) (payment-cleared ?o))
  :effect (and (shipped ?o) (not (packed ?o)))
)
```

Why this still matters for an Agentic AI engineer: when you give an LLM agent a `ship_order` tool, you are informally re-creating this precondition/effect contract in the tool's docstring and the agent's system prompt. Framing your tool design this way — explicit preconditions, explicit effects — makes agents far more reliable, because you can validate preconditions in code rather than trusting the LLM to remember them.

### 2.2 LLM-driven planning: ReAct and plan-and-execute

LLM agents replace formal search with **reasoning traces interleaved with actions**. The foundational pattern is **ReAct** (Yao et al., 2022): at each step the model emits a *thought* (reasoning about what to do), an *action* (a tool call), and then observes the *result*, feeding it back in for the next thought. This loop trades formal completeness for flexibility — the "domain model" is whatever the LLM infers from tool descriptions and prior context, rather than a hand-written PDDL file.

A more structured variant is **plan-and-execute**: the agent first produces an explicit multi-step plan (a list of subtasks), then executes each step, optionally replanning if a step fails or the world changes. This is more token-efficient than pure ReAct for long tasks (you don't re-reason about the whole plan at every step) and gives you a natural checkpoint for human review before execution starts.

```python
# Plan-and-execute skeleton (framework-agnostic pseudocode)
def plan_and_execute(goal: str, tools, llm):
    plan = llm.generate_plan(goal, available_tools=tools)  # e.g. ["search flights", "check budget", "book"]
    results = []
    for step in plan:
        outcome = execute_step(step, tools)
        if outcome.failed:
            plan = llm.replan(goal, completed=results, failed_step=step, error=outcome.error)
            continue
        results.append(outcome)
    return results
```

```mermaid
flowchart TD
    Start([Goal received]) --> Plan[LLM generates step-by-step plan]
    Plan --> Step[Execute next step / tool call]
    Step --> Check{Step succeeded?}
    Check -->|yes| More{More steps?}
    Check -->|no| Replan[LLM replans given failure + state]
    Replan --> Step
    More -->|yes| Step
    More -->|no| Done([Return final result])
```

### 2.3 Hierarchical task decomposition

Both classical and LLM planning benefit from **hierarchy**: decompose a high-level goal ("plan a product launch") into subgoals ("write copy", "schedule social posts", "brief support team"), each of which may itself be decomposed until you reach primitive actions a tool can execute. This is the same idea as Hierarchical Task Network (HTN) planning in classical AI, and it's why frameworks like LangGraph let you nest subgraphs, and why CrewAI's "Flows" let a flow call into a "Crew" as a single step — hierarchy bounds the search/reasoning space at each level so the agent isn't trying to reason about 40 steps simultaneously.

---

## 3. Decision-Making Under Uncertainty

### 3.1 Why this is unavoidable for agents

Every real agent acts with incomplete information: a tool call might fail silently, a retrieved document might be stale, an LLM's confidence in its own reasoning is not calibrated to actual correctness. Decision theory gives you the vocabulary to reason about this formally instead of just hoping the model "figures it out."

### 3.2 MDPs and POMDPs

A **Markov Decision Process (MDP)** models sequential decision-making where the agent knows the current state exactly: it's defined by states `S`, actions `A`, a transition function `P(s'|s,a)`, and a reward function `R(s,a)`. The agent's goal is a **policy** `π(s) → a` that maximizes expected cumulative reward. This is the formal backbone of reinforcement learning, and it's a reasonable model for, say, a game-playing agent with full state visibility.

Most real agentic tasks are better modeled as a **Partially Observable MDP (POMDP)**: the agent cannot observe the true state directly, only noisy or partial **observations**. It must maintain a **belief state** — a probability distribution over possible true states — and choose actions based on that belief, not ground truth. This is exactly the situation an LLM agent is in when, say, it calls a search tool and gets back a possibly-stale or possibly-wrong result: it doesn't know the true state of the world, only an observation of it, and every subsequent action should be conditioned on uncertainty about that observation rather than treating it as ground truth.

```mermaid
flowchart LR
    subgraph POMDPLoop["POMDP loop"]
    S[True state<br/>unknown to agent] -->|generates| O[Observation<br/>tool output, doc, API response]
    O --> B[Belief update<br/>probability over possible states]
    B --> A[Action selection<br/>given belief, not truth]
    A -->|changes| S
    end
```

Practically: this is *why* you should design agents to express uncertainty ("I found conflicting information — X says A, Y says B") rather than silently picking one source, and why techniques like self-consistency (sampling multiple reasoning paths and checking agreement) and asking a tool to return confidence/freshness metadata are principled, not just defensive coding.

### 3.3 Expected utility and calibration

**Expected utility theory** says a rational agent should choose the action that maximizes `Σ P(outcome) × U(outcome)` — not the action with the best-case outcome, and not the action that's merely "most likely to work" if the failure cost is catastrophic. This is why an agent authorized to send an email should weigh a low-probability-but-catastrophic outcome (sending confidential data to the wrong person) more heavily than a merely-annoying one (a typo), even if the typo is more likely.

The practical failure mode to know: LLMs are notoriously **poorly calibrated** — a model's stated confidence ("I'm 95% sure") often doesn't track its actual accuracy. This is why production agent systems layer external calibration signals on top of the model's own claims: retrieval-grounding (does the answer cite a real source?), self-consistency sampling, or a second model acting as a judge/critic.

::: warning
Never let an agent gate an irreversible action purely on its own stated confidence. A model claiming "95% sure" carries no statistical guarantee — treat it as a hint at best, and require an external signal (a citation, a second model's check, a human) before anything with real-world consequences fires.
:::

### 3.4 Exploration vs. exploitation

Borrowed from bandit/RL theory: should the agent use the tool/strategy it already knows works (**exploit**), or try a new approach that might work better (**explore**)? This shows up concretely in agent design when, e.g., an agent has multiple tools that can answer the same question (a cached lookup vs. a live API call) — always exploiting the cheap cached path risks staleness; always exploring (calling the live API) is slow and expensive. Production systems typically hardcode a policy here (e.g., "prefer cache, but explore the live path every N requests or when confidence is low") rather than letting the LLM decide unsupervised, because unsupervised exploration is expensive and unpredictable.

---

## 4. Multi-Agent Systems

### 4.1 Why decompose into multiple agents at all

A single agent with a giant system prompt and 40 tools tends to confuse itself — tool selection accuracy drops, and the context window fills with instructions irrelevant to the current step. **Multi-agent systems (MAS)** decompose a task across multiple specialized agents, each with a narrow tool set, a focused prompt, and a clear responsibility. This is a direct application of the classical distributed-AI insight that decomposition improves both accuracy (smaller, focused context) and maintainability (you can update one agent's prompt without breaking others).

### 4.2 Coordination topologies

- **Hierarchical / supervisor.** One "supervisor" agent receives the task, decides which specialist agent to delegate to, and either returns control after each delegation or manages the whole workflow. This is the dominant pattern in LangGraph's `langgraph-supervisor` and in CrewAI's hierarchical process — it's easy to reason about and debug because there's a single point of control, but the supervisor is a bottleneck and single point of failure.
- **Peer-to-peer / conversational.** Agents message each other directly with no central controller (AutoGen's `GroupChat` is the classic example) — more flexible, but harder to bound: without careful termination conditions, peer agents can loop indefinitely agreeing with or restating each other.
- **Market-based / auction.** Agents "bid" for tasks based on estimated capability or cost, and a broker assigns work to the highest-value bidder. Rare in current LLM-agent frameworks, but standard in classical multi-agent robotics and worth knowing as a coordination pattern when you have many interchangeable worker agents and want load-based assignment rather than fixed roles.

```mermaid
sequenceDiagram
    participant U as User
    participant S as Supervisor Agent
    participant R as Researcher Agent
    participant W as Writer Agent

    U->>S: "Write a report on competitor pricing"
    S->>R: Delegate: gather pricing data
    R->>R: Uses search + scraping tools
    R-->>S: Returns structured findings
    S->>W: Delegate: draft report from findings
    W-->>S: Returns draft report
    S-->>U: Final report
```

### 4.3 Communication, state, and failure isolation

Two design questions dominate multi-agent reliability:

1. **What do agents share — full message history, or a structured summary?** Passing full history (as AutoGen's GroupChat does by default) is simple but burns tokens fast and lets irrelevant tangents pollute every agent's context. Passing a structured, curated state object (as LangGraph's `StateGraph` encourages) is more work to design but scales better and is easier to debug because you can inspect exactly what each agent received.
2. **How do you stop a failure in one agent from cascading?** Give every agent a bounded number of retries/turns, an explicit "I cannot complete this" exit path, and — for anything with side effects (sending money, deleting data, sending external messages) — a human-in-the-loop checkpoint before the action executes. This mirrors classical distributed-systems practice (circuit breakers, timeouts) applied to a system where the "unreliable node" is a probabilistic language model rather than a flaky network call.

::: warning
Multi-agent failure compounds fast: two agents that each fail independently 10% of the time fail the overall task closer to 19% of the time, and a supervisor that blindly trusts sub-agent output propagates that failure downstream instead of catching it. Bound retries/turns per agent and keep a human-in-the-loop gate on anything irreversible.
:::

### 4.4 Emergent behavior and evaluation

Multi-agent systems exhibit **emergent behavior** that's hard to predict from any single agent's spec — two agents can fall into repetitive loops, over-defer to each other, or collectively hallucinate a shared false premise neither would have alone. This is why evaluating a multi-agent system requires testing the *system*, not just each agent in isolation: run end-to-end scenario tests, log full inter-agent transcripts, and set hard step/turn budgets as a safety net independent of whether the logic "looks" like it should terminate.

---

## Sources & further reading

- [Building Effective AI Agents](https://www.anthropic.com/research/building-effective-agents) — Anthropic's framework for workflows vs. agents and five composable workflow patterns; foundational reading for how much autonomy to grant an agent.
- [ReAct: Synergizing Reasoning and Acting in Language Models (arXiv:2210.03629)](https://arxiv.org/abs/2210.03629) — the original paper defining the thought/action/observation loop that underlies almost every LLM tool-calling agent.
- [Planning Domain Definition Language — Wikipedia](https://en.wikipedia.org/wiki/Planning_Domain_Definition_Language) — accessible overview of PDDL/STRIPS-style classical planning, preconditions, and effects.
- [POMDPs for Dummies](http://www.pomdp.org/tutorial/index.html) — an intuition-first (formula-light) tutorial on belief states and planning under partial observability.
- [Partially observable Markov decision process — Wikipedia](https://en.wikipedia.org/wiki/Partially_observable_Markov_decision_process) — formal definition and the belief-state policy framing referenced in section 3.2.
- [LangGraph: Multi-Agent Workflows](https://www.langchain.com/blog/langgraph-multi-agent-workflows) — LangChain's own writeup on supervisor vs. peer-to-peer multi-agent topologies, directly relevant to section 4.2.
- [LangGraph Multi-Agent Supervisor reference](https://reference.langchain.com/python/langgraph-supervisor) — API reference for the hierarchical supervisor pattern discussed above.
- [Towards Open-World Retrieval-Augmented Generation on Knowledge Graph: A Multi-Agent Collaboration Framework (arXiv:2509.01238)](https://arxiv.org/html/2509.01238v2) — recent (2025) research on treating knowledge-graph retrieval itself as a multi-agent decision problem, relevant to section 1.1.

## Hands-on project idea

Build a **"research-to-brief" agent** that must reason under uncertainty and cite its sources:

1. Give it a vector store over a small set of documents (e.g., 10–20 PDFs on a topic you know well) and a tiny hand-built knowledge graph (a JSON file of `(entity, relation, entity)` triples) covering key facts in those documents.
2. Implement the plan-and-execute loop from section 2.2: the agent first drafts a research plan (a list of sub-questions), then answers each by querying *both* the vector store and the KG, and must flag any sub-question where the two sources disagree instead of silently picking one (this exercises section 3.2/3.3's uncertainty handling).
3. Add a second agent — a "critic" — that reviews the draft brief against the retrieved sources and rejects any claim it can't trace to a citation, sending it back for revision (a minimal hierarchical multi-agent system, section 4.2).
4. Log the full plan, every tool call, every disagreement flagged, and every critic rejection, so you can inspect *why* the agent made each decision — this observability habit is what separates a debuggable agent from a black box.
