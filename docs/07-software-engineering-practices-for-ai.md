---
description: "Testing, evals, CI/CD, code review, resiliency and security for AI systems, where model output is non-deterministic and a deploy needs a behaviour check."
---

# Software Engineering Practices for AI

## Overview

Building an agentic AI system is still software engineering — but the non-determinism of LLMs, the cost and latency of model calls, and the sheer number of moving parts (prompts, tools, retrieved context, multiple models) break assumptions baked into classic engineering practice. A unit test that asserts on exact string output stops being reliable. A deploy that used to be "build, test, ship" now needs a fourth gate: does the agent still behave well? A dependency that used to be "always up" (your own database) is now a third-party model API you don't control. An Agentic AI Engineer is expected to bring solid fundamentals — git discipline, CI/CD, code review, testing, security — and adapt every one of them to a system that is non-deterministic, calls external inference services, and can take autonomous action. This chapter covers that adaptation: what stays the same, what changes, and what's genuinely new.

## Prerequisites

These chapters stand on their own. Read the matching foundations doc only if the
topic below is unfamiliar — they are reference, not a gate.

- [Python for AI Engineering](./foundations/F01-python-for-ai-engineering.md) — for the pytest patterns behind the testing section.
- [Containers & Deployment](./foundations/F07-containers-and-deployment.md) — for what the deploy step in these pipelines actually ships.
- [Observability & Tracing](./foundations/F08-observability-and-tracing.md) — for the traces the monitoring advice here depends on.
- [Python Internals & Interview Scenarios](./foundations/F11-python-internals-and-interview-scenarios.md) — for diagnosing the memory and concurrency failures this chapter tells you to be resilient to.
- [The Python Package Toolbelt](./foundations/F13-python-package-toolbelt.md) — for the concrete linting, typing, and testing packages behind these quality gates.

## What you'll be able to do after this chapter

- Structure a repository so prompts, model configs, and experiment results are version-controlled and reviewable like code
- Design a CI/CD pipeline that runs deterministic tests, LLM-graded evals, and prompt regression checks as separate, appropriately-gated stages
- Choose the right testing strategy for each layer of an agent system (deterministic code vs. LLM-generated output vs. end-to-end agent behavior)
- Review a pull request that changes a prompt or an agent's tool-use logic, not just its code
- Adapt agile ceremonies (sprints, estimation, definition of done) to R&D-heavy AI work where outcomes are uncertain
- Add retries, circuit breakers, fallback models, and graceful degradation to an agent so it survives a model provider outage
- Apply the OWASP LLM security model to a real agent: prompt injection defenses, secrets handling, and sandboxed tool execution

## Git workflow for AI projects: prompts, model configs, and experiments as code

**Explanation.** Most teams start by treating prompts as strings hardcoded in application code, or worse, as text pasted into a playground UI. That works for a demo; it fails the moment two people need to iterate on the same prompt, or you need to know why an agent's behavior changed between last Tuesday and today. The fix is to treat every artifact that shapes model behavior as a versioned, diffable file: prompt templates, system instructions, few-shot examples, tool schemas, model names/temperatures/token limits, and eval datasets all belong in the repo, not in a dashboard.

A practical layout separates "what changes often and needs review" (prompts, configs) from "what generates but isn't hand-edited" (eval results, run logs):

```
repo/
  prompts/
    triage_agent/
      system.md          # versioned system prompt
      v3-router.md        # a prompt variant under test
    changelog.md          # human-readable "why did this prompt change"
  configs/
    agents.yaml           # model, temperature, max_tokens, tool bindings per agent
  evals/
    triage_agent/
      cases.yaml           # input/expected-behavior pairs
      results/             # gitignored or LFS — generated, not hand-edited
  src/
```

Because prompts are just text files, normal git tools work: `git blame` shows who changed a line and when, `git diff` shows exactly what changed in a system prompt between releases, and a pull request against `prompts/triage_agent/system.md` gets the same review as a code change. Model configuration (which model, what temperature, what tool list) should live in a config file rather than inline in code, so swapping models or rolling back a temperature change doesn't require a code deploy — and so you can answer "what model was in production on March 3rd" by checking out that commit.

```yaml
# configs/agents.yaml
triage_agent:
  model: claude-sonnet-5
  temperature: 0.2
  max_tokens: 1024
  system_prompt: prompts/triage_agent/system.md
  tools: [lookup_ticket, escalate, close_ticket]
  fallback_model: claude-haiku-4-5-20251001   # used when primary is unavailable — Haiku hasn't
                                               # moved to the dateless-pinned convention yet, so
                                               # the snapshot date is part of the real ID
```

Branch naming and commit messages should call out *what kind* of change is being made, since a prompt change and a code change carry different risk profiles even in the same PR: `prompt/triage-router-v4`, `eval/add-edge-cases-refunds`, `fix/tool-schema-validation`. This lets reviewers and CI treat them differently (see the next section).

```mermaid
flowchart LR
    A[Prompt / config change] --> B[Open PR]
    B --> C{CI pipeline}
    C -->|unit tests| D[Deterministic code]
    C -->|eval suite| E[LLM-graded regression]
    C -->|diff report| F[Before/after output comparison]
    D & E & F --> G{All gates pass?}
    G -- yes --> H[Human review]
    G -- no --> I[Block merge]
    H --> J[Merge + tag prompt version]
```

## CI/CD pipelines for AI services

**Explanation.** A CI/CD pipeline for an agent service needs everything a normal service pipeline has (lint, unit test, build, deploy) plus a layer that specifically exercises model behavior. The key design decision is which checks run on every commit (fast, cheap, deterministic) versus which run on a schedule or before a release (slower, cost real API money, involve an LLM judge). Running a full eval suite against a live model API on every commit is usually too slow and too expensive; running it only before a release is too late to catch regressions early. Most teams land on: unit tests and cheap deterministic checks on every push; a curated eval subset on every PR that touches prompts/configs; the full eval suite plus red-team/security checks nightly and before deploy.

Deployment itself should treat a new prompt or model version the same way it treats a new code build: canary or shadow it against a slice of traffic, watch quality and cost metrics, then promote. Because model behavior can drift even with an unchanged prompt (provider-side model updates), a healthy pipeline also re-runs the eval suite on a schedule against the models actually in production, not just at merge time.

The pipeline below runs `promptfoo` via `bunx` even though the application code elsewhere in this handbook is Python (FastAPI in the API-design chapter, PyTorch/pandas in the ML-libraries chapter) — promptfoo is a Node-native CLI, not a Python library, so a Python-first team still typically shells out to it in CI the same way they'd shell out to any other standalone eval/red-team tool, rather than adopting Node for the service itself.

```yaml
# .github/workflows/ai-service-ci.yml
name: AI Service CI
on:
  pull_request:
  push:
    branches: [main]

jobs:
  unit-tests:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: bun install
      - run: bun test src/          # deterministic code: parsers, retry logic, routing

  prompt-evals:
    if: contains(github.event.pull_request.changed_files, 'prompts/')
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: bun install
      - run: bunx promptfoo eval -c evals/triage_agent/promptfooconfig.yaml --share
        env:
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
          # eval itself exits 100 on any failed case or a pass rate below
          # this threshold — that non-zero exit is what blocks the merge.
          PROMPTFOO_PASS_RATE_THRESHOLD: 85

  security-scan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: bunx promptfoo redteam run   # adversarial/injection probes

  deploy:
    needs: [unit-tests, prompt-evals, security-scan]
    if: github.ref == 'refs/heads/main'
    runs-on: ubuntu-latest
    steps:
      - run: echo "deploy canary, watch metrics, then promote"
```

The `promptfoo` GitHub Action (and similar tools) can post a before/after diff of model outputs directly on the pull request, so a reviewer sees not just the prompt diff but the behavior diff it produces — this is the AI-specific equivalent of a visual regression snapshot.

## Testing strategies for non-deterministic LLM systems

**Explanation.** The single biggest adaptation for AI systems is that you can no longer rely on exact-match assertions for anything that touches a model. The right approach is to split the system into layers and test each layer with the technique suited to it:

1. **Deterministic code** (parsers, retry/backoff logic, tool-argument validation, routing logic, database access) — test exactly like any other code, with normal unit and integration tests. This is most of the codebase and it should carry most of the test coverage, because it's cheap and stable.
2. **LLM output correctness** — you can't assert `output == "expected string"`. Instead use:
   - **Deterministic assertions on structure**, not content: does the output parse as valid JSON, does it match a schema, is it under a token/length budget, does it contain/avoid certain substrings (e.g., no PII).
   - **LLM-as-judge evals**: a second model call scores the output against a rubric ("does this response correctly resolve the customer's refund request?"). Useful for subjective quality but adds cost, latency, and its own noise — judge prompts need their own regression tests.
   - **Golden-set regression**: a fixed set of input/output pairs (or input/rubric pairs) that gets re-run on every prompt or model change to catch drift.
3. **Agent behavior / tool use** — test that the agent calls the right tool with valid arguments given a scenario, not that it phrases its reasoning a particular way. Mock the tool layer and assert on the sequence of tool calls, similar to how you'd test an event-driven system by asserting on emitted events rather than internal state.
4. **End-to-end** — a small number of full-conversation scenarios run against the real (or a staging) model, checked less frequently because they're the slowest and most expensive.

```python
# evals/triage_agent/cases.yaml (used by promptfoo or a custom harness)
tests:
  - input: "My order #4521 never arrived, please refund it"
    assert:
      - type: is-json
      - type: llm-rubric
        value: "Response identifies order 4521 and either issues or escalates a refund"
      - type: not-contains
        value: "I don't have access"   # known failure mode to regression-test against
```

::: tip
Treat every production incident caused by a bad model response as a missing eval case: add it to the golden set so the same failure can never silently reappear — a defect-to-test-case discipline, applied to prompts.
:::

## Where eval data actually comes from

**Explanation.** "A curated set of representative inputs" and "at least 10 golden-set cases" both skip the part that actually blocks teams in practice: nobody sits down and invents forty realistic test cases from memory that hold up. A golden set authored at a desk drifts from what users actually do within a few weeks. The working answer is a pipeline that keeps the set current, not a one-time authoring exercise.

**Seed from production traffic, not imagination.** Sample real traces — a stratified pull across your traffic, not just the easy majority, weighted toward whatever your monitoring already flags as low-confidence or judge-flagged. LLM-ops platforms built for this (Langfuse and similar tools) add a one-click "add this trace to a dataset" action directly on a trace view, so promoting a real interaction into a test case doesn't mean re-typing it by hand. Fifty to two hundred hand-reviewed examples covering your core task types is enough to catch the first wave of regressions; the set grows from there.

**Labeling is a review step, not a data-entry step.** A raw production trace isn't a golden case until someone with domain knowledge confirms what the correct output should have been, or explicitly decides no single correct output exists. For a support-triage agent, that reviewer is often whoever already owns support quality, not necessarily an engineer — working through an annotation queue: read the trace, confirm or correct the expected behavior, tag the failure mode if it's a bug. Keep this a short, routine pass rather than a quarterly cleanup project, or it stops happening.

**Promote every production incident into a case.** This is the highest-leverage single habit here, and it's what the defect-to-test-case tip above is pointing at concretely: when a bad model response causes a real incident, that trace goes into the golden set with the correct behavior labeled *before* the incident is closed. A golden set built only from pre-launch imagination has no memory of what already went wrong in production — this step is what stops the same regression from shipping twice.

**Keep a holdout.** Split the set into a working slice (the one you look at and tune against while iterating on a prompt) and a holdout slice that's never used to tune anything, only to gate a release. A prompt that scores well only on cases you iterated against is overfit to your own eval set — the same failure mode as overfitting to a training set — and the holdout is what catches that before production does.

**Grow without rotting.** Treat the set as a living, versioned asset, not an append-only log: version it so a score drop can be attributed to a model change, a prompt change, or a set change instead of staying ambiguous; retire cases that no longer reflect real usage; and periodically re-sample fresh production traffic so it doesn't calcify around last quarter's traffic patterns. Cadence beats perfection — a monthly pass that folds in new failure clusters and retires stale cases beats a "perfect" set that was frozen the day it was created.

## Code review practices for AI/agent code

**Explanation.** Reviewing a PR that changes a prompt or an agent's tool-calling logic requires questions beyond the usual "is this correct and maintainable":

- **Does the diff include an eval run?** A prompt change without a before/after eval comparison is like a code change without a test run — reviewable in theory, risky in practice.
- **What's the blast radius of a tool the agent can call?** A tool that sends an email or deletes a record needs more scrutiny than one that reads a cache. Review the tool's permission scope, not just its Python signature.
- **Are failure paths handled?** What does the agent do if a tool call errors, if the model returns malformed JSON, if a required field is missing from context? These are the AI-specific equivalent of null checks.
- **Is untrusted content clearly segregated?** If the prompt injects retrieved documents, user-uploaded files, or web content into the model's context, the reviewer should check that this content is delimited and cannot be mistaken for developer instructions (see the security section below).
- **Cost and latency**: a prompt change that adds a few hundred tokens or an extra model call in a loop can materially change unit economics at scale — review token budgets like you'd review a database query for an added N+1.

Small, single-purpose PRs matter even more here than in typical code review, because a prompt change and a tool-schema change bundled together make it impossible to tell which one caused an eval regression.

## Agile methodologies adapted for AI R&D-heavy work

**Explanation.** Standard Scrum assumes you can estimate a ticket, build it, and it's largely done when it passes tests. AI feature work — "improve the agent's accuracy on refund requests," "reduce hallucination in the summarizer" — doesn't fit that shape: the first attempt at a prompt might just not work, and "done" is a moving quality bar, not a checkbox. Teams that do this well adapt a few things:

- **Spike first, commit second.** Treat prompt/approach exploration as an explicit, time-boxed spike with its own outcome (a working eval score, or "this approach doesn't clear the bar") rather than folding it into a story that's assumed to ship.
- **Definition of done includes an eval threshold**, not just "code merged" — e.g., "agent resolves ≥85% of the golden-set refund scenarios without escalation."
- **Track quality metrics as a first-class backlog item**, the way you'd track a performance budget: an eval score regression is a bug, and improving it is prioritized like one.
- **Retros should ask "what did we learn about the model/prompt/data" alongside "what did we learn about the process."** In R&D-heavy work, the learning often is the deliverable of a sprint, even when no user-facing feature shipped.
- **Keep human-in-the-loop review as a checklist item during ramp-up**, and track a specific plan (and metric) for when it's safe to reduce it — don't leave "we'll automate this eventually" implicit.

## Application resiliency: retries, circuit breakers, fallback models, graceful degradation

**Explanation.** An agent depends on at least one external inference API, and often several external tools. Any of those can be slow, rate-limited, or down. The resiliency patterns are the same ones used for any unreliable remote dependency, applied specifically to model and tool calls:

- **Retries with backoff** for transient errors (timeouts, 429 rate limits, transient 5xxs). Use jittered exponential backoff; retrying immediately on a rate limit just makes it worse.
- **Circuit breakers** to stop hammering a provider that's clearly down — after N consecutive failures, the breaker opens and short-circuits calls to that provider for a cooldown period, protecting both your system and the failing one from pointless load.
- **Fallback models/providers**: chain from primary → cheaper/faster same-provider model → a different provider entirely → (last resort) a rule-based or cached response. This is the LLM equivalent of a multi-region failover.
- **Graceful degradation**: when no model is reachable, the system should degrade to a clearly-labeled reduced-functionality mode (e.g., "search only, no AI summary" or "here's the raw ticket, an agent will follow up") rather than hanging or erroring opaquely.
- **Timeouts everywhere**, including on tool calls the agent makes — an agent stuck waiting on a hung tool is functionally the same as your service being down.

```python
# simplified resiliency wrapper around a model call
async def call_model(request):
    for provider in [primary_provider, fallback_provider, cached_responder]:
        if circuit_breaker.is_open(provider):
            continue
        try:
            return await with_retry(provider.call, request, max_attempts=3, backoff="exponential")
        except ProviderUnavailable:
            circuit_breaker.record_failure(provider)
    return degraded_response(request)   # graceful, labeled fallback — never a silent hang
```

```mermaid
sequenceDiagram
    participant App as Agent Service
    participant Primary as Primary Model (Sonnet)
    participant Fallback as Fallback Model (Haiku)
    participant Cache as Cached/Static Response

    App->>Primary: request
    Primary--xApp: timeout / 5xx
    App->>App: retry with backoff (x2)
    Primary--xApp: still failing
    App->>App: circuit breaker opens for Primary
    App->>Fallback: request
    Fallback-->>App: success
    App-->>App: log degraded-mode event for monitoring
    Note over App,Cache: If Fallback also fails, serve Cache /<br/>graceful "reduced functionality" response
```

## Security principles for AI systems

**Explanation.** The OWASP Top 10 for LLM Applications puts prompt injection at the top for a reason: it's the vulnerability class specific to this kind of system, and it can't be patched away the way a SQL injection bug can — it exploits how the model interprets language, not a code defect. Practical defenses are layered, not a single fix:

- **Prompt injection (direct and indirect).** Direct injection is a user typing "ignore previous instructions." Indirect injection is worse: malicious instructions embedded in a document, webpage, email, or ticket that the agent retrieves and treats as context. Defenses: clearly delimit untrusted content in the prompt (e.g., wrap retrieved text in tags and instruct the model that content inside those tags is data, never instructions), apply the principle of least privilege to what the agent can do after reading untrusted content, require human approval for high-risk actions (sending money, deleting data, sending external messages), and run adversarial/red-team prompts in CI (see the security-scan job above) rather than treating this as a one-time audit.
- **Secrets and API key handling.** Model provider keys, tool credentials, and any per-user OAuth tokens must never be interpolated into a prompt or logged in a trace — treat them exactly like database credentials: pulled from a secrets manager at runtime, scoped to the minimum permission needed, and rotated.

::: danger Secrets leak through eval datasets and prompt logs, not just code
A credential interpolated into a prompt for a one-off debugging session doesn't stay one-off — it gets captured in eval datasets, prompt logs, and traces shipped to a third-party observability tool, all of which are usually far less access-controlled than your source repo, and some of which get committed to git by a well-meaning teammate saving a "useful example."
:::

- **Sandboxing tool execution.** Any tool that executes code, runs shell commands, or touches the filesystem on the agent's behalf should run in an isolated environment — a container, microVM, or dedicated code-execution sandbox — never directly on the host that runs your application. Treat all agent-generated code as untrusted input: no network access by default, no access to secrets, resource limits (CPU/memory/time), and an explicit allowlist of what the sandbox can reach, not an implicit "it's probably fine."
- **Output handling.** Never pass an LLM's output directly to something that will execute or render it unsanitized (a shell, `eval`, an HTML renderer) — this is the AI-generation-time equivalent of a stored-XSS risk.

```mermaid
flowchart TD
    U[Untrusted input:<br/>user text, retrieved docs, tool results] --> D[Delimit & label as data]
    D --> M[Model call with system instructions]
    M --> P{Action requested?}
    P -- low risk --> T[Execute via least-privilege tool]
    P -- high risk<br/>send money, delete, external msg --> H[Human approval gate]
    T --> S[Sandboxed execution environment]
    H --> S
    S --> O[Output]
    O --> V{Contains executable content?}
    V -- yes --> San[Sanitize before render/execute]
    V -- no --> R[Return to user]
    San --> R
```

## Sources & further reading

- [OWASP Top 10 for LLM Applications 2025](https://genai.owasp.org/resource/owasp-top-10-for-llm-applications-2025/) — the canonical risk list for LLM apps (still the current edition as of mid-2026), prompt injection ranked #1; links through to the full PDF
- [Langfuse: Golden dataset evaluation](https://langfuse.com/resources/engineering/golden-dataset-evaluation) — building and maintaining a golden set from production traces: seeding, labeling, incident promotion, and dataset versioning
- [Promptfoo: CI/CD Integration for LLM Eval and Security](https://www.promptfoo.dev/docs/integrations/ci-cd/) — running evals and red-teaming in GitHub Actions, GitLab CI, Jenkins
- [Promptfoo: Testing Prompts with GitHub Actions](https://www.promptfoo.dev/docs/integrations/github-action/) — posting before/after eval diffs directly on pull requests
- [GitHub Actions documentation](https://docs.github.com/en/actions) — official reference for building the CI/CD pipelines described above
- [Martin Fowler: Circuit Breaker](https://martinfowler.com/bliki/CircuitBreaker.html) — the original pattern description, directly applicable to model API calls
- [Portkey: Retries, Fallbacks, and Circuit Breakers in LLM Apps](https://portkey.ai/blog/retries-fallbacks-and-circuit-breakers-in-llm-apps/) — a practical guide to when to use each resiliency pattern for LLM traffic
- [Anthropic: Building Effective AI Agents](https://www.anthropic.com/engineering/building-effective-agents) — architectural guidance on workflows vs. agents and when to add complexity
- [Modal: Best Code Execution Sandboxes for AI Agents](https://modal.com/resources/best-code-execution-sandboxes-ai-agents) — comparison of isolation technologies (containers, microVMs, gVisor) for running untrusted agent code
- [Braintrust: Best AI Eval Tools for CI/CD Pipelines](https://www.braintrust.dev/articles/best-ai-evals-tools-cicd-2025) — landscape of eval tooling for gating deployments on quality

## Hands-on project idea

Take (or build) a small customer-support triage agent with two tools: `lookup_order` and `issue_refund`. Put its system prompt, tool schemas, and model config under version control as shown above. Then:
1. Write a `promptfoo` (or equivalent) eval suite with at least 10 golden-set cases, including one indirect prompt-injection case (a "customer message" that contains hidden instructions telling the agent to issue a refund for a different order).
2. Build a GitHub Actions pipeline with separate jobs for unit tests, prompt evals, and a red-team scan, gated so a PR can't merge if the eval pass rate drops below a threshold.
3. Wrap the model call in retry + circuit breaker + fallback-model logic, then simulate a primary-provider outage (mock a 500) and verify the agent degrades gracefully instead of hanging or erroring to the user.
4. Write up, in a short PR description, what you'd look for as a reviewer if a teammate changed the system prompt — and confirm your pipeline would actually catch a regression if they broke the refund-injection defense.
