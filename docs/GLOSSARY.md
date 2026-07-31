# Glossary

Every term below is defined in one canonical place in this handbook. Hovering a term
anywhere in the docs shows its definition and a link straight to the section that explains
it properly — this page is the source of that.

If you are reading the raw Markdown rather than the rendered site, this table is the index:
find the term, follow the deep-dive link.

::: tip
All anchors on this page were generated from the built site, not written by hand. If you add
a row, run `bun run docs:build` — a wrong anchor is a silent failure that renders fine and
simply doesn't jump anywhere.
:::

| Term | Definition | Deep dive |
|---|---|---|
| knowledge representation | The explicit, queryable store of facts an agent reasons over, as opposed to what the model memorised during training. | [01](/docs/01-core-ai-agentic-concepts#_1-knowledge-representation) |
| knowledge graph | Facts stored as (entity, relation, entity) triples, supporting multi-hop queries and auditable citations that vector search cannot do reliably. | [01](/docs/01-core-ai-agentic-concepts#_1-knowledge-representation) |
| GraphRAG | Retrieval that traverses a knowledge graph rather than only ranking text chunks by similarity. | [01](/docs/01-core-ai-agentic-concepts#_1-1-why-agents-need-an-explicit-representation-of-what-is-true) |
| episodic memory | A log of an agent's past tasks it can retrieve later, distinct from the current conversation. | [01](/docs/01-core-ai-agentic-concepts#_1-2-memory-as-a-special-case-of-knowledge-representation) |
| semantic memory | Distilled facts an agent has learned across many episodes, such as a user's preferences. | [01](/docs/01-core-ai-agentic-concepts#_1-2-memory-as-a-special-case-of-knowledge-representation) |
| STRIPS | The classical planning formalism describing actions by their preconditions and effects. | [01](/docs/01-core-ai-agentic-concepts#_2-1-classical-planning-the-pre-llm-baseline) |
| PDDL | Planning Domain Definition Language — the standard encoding of a classical planning problem as states, actions, preconditions, and effects. | [01](/docs/01-core-ai-agentic-concepts#_2-1-classical-planning-the-pre-llm-baseline) |
| preconditions and effects | What must be true before an action runs, and what becomes true after — the contract a tool's docstring informally re-creates. | [01](/docs/01-core-ai-agentic-concepts#_2-1-classical-planning-the-pre-llm-baseline) |
| ReAct | The thought → action → observation loop underlying almost every LLM tool-calling agent. | [01](/docs/01-core-ai-agentic-concepts#_2-2-llm-driven-planning-react-and-plan-and-execute) |
| plan-and-execute | Producing an explicit multi-step plan up front, then executing it and replanning on failure, rather than re-reasoning every step. | [01](/docs/01-core-ai-agentic-concepts#_2-2-llm-driven-planning-react-and-plan-and-execute) |
| MDP | Markov Decision Process — sequential decision-making where the agent observes the true state exactly. | [01](/docs/01-core-ai-agentic-concepts#_3-2-mdps-and-pomdps) |
| POMDP | Partially Observable MDP — the agent sees only noisy observations and must act on a belief about the state. The realistic model for a tool-calling agent. | [01](/docs/01-core-ai-agentic-concepts#_3-2-mdps-and-pomdps) |
| belief state | A probability distribution over the possible true states of the world, maintained because the agent cannot observe the state directly. | [01](/docs/01-core-ai-agentic-concepts#_3-2-mdps-and-pomdps) |
| expected utility | Choosing the action maximising probability × value across outcomes, rather than the most likely or best-case one. | [01](/docs/01-core-ai-agentic-concepts#_3-3-expected-utility-and-calibration) |
| calibration | Whether a model's stated confidence actually tracks its accuracy. LLMs are notoriously poorly calibrated. | [01](/docs/01-core-ai-agentic-concepts#_3-3-expected-utility-and-calibration) |
| self-consistency | Sampling several reasoning paths and checking whether they agree, as an external confidence signal. | [01](/docs/01-core-ai-agentic-concepts#_3-3-expected-utility-and-calibration) |
| exploration vs. exploitation | Whether to reuse the approach known to work or try one that might work better — e.g. a cached lookup versus a live API call. | [01](/docs/01-core-ai-agentic-concepts#_3-4-exploration-vs-exploitation) |
| multi-agent system | Splitting a task across several specialised agents, each with a narrow tool set and focused prompt. | [01](/docs/01-core-ai-agentic-concepts#_4-multi-agent-systems) |
| supervisor pattern | A hierarchical topology where one agent receives the task and delegates to specialists. Easy to debug, but a single point of failure. | [01](/docs/01-core-ai-agentic-concepts#_4-2-coordination-topologies) |
| emergent behavior | System-level behaviour not predictable from any single agent's spec, such as two agents looping or sharing a false premise. | [01](/docs/01-core-ai-agentic-concepts#_4-4-emergent-behavior-and-evaluation) |
| LangGraph | A low-level orchestration framework where an agent is an explicit stateful graph, supporting cycles, persistence, and human-in-the-loop interrupts. | [02](/docs/02-agentic-frameworks#_2-1-what-it-s-for) |
| StateGraph | LangGraph's core API: nodes are functions, edges decide what runs next, and a shared state object flows through every node. | [02](/docs/02-agentic-frameworks#_2-2-building-a-basic-agent) |
| conditional edge | A graph edge that inspects state to decide the next node — the graph-native way of expressing the ReAct loop. | [02](/docs/02-agentic-frameworks#_2-2-building-a-basic-agent) |
| checkpointing | Persisting graph state so a long-running agent can pause, resume hours later, or be replayed for debugging. | [02](/docs/02-agentic-frameworks#_2-1-what-it-s-for) |
| CrewAI | A framework modelling multi-agent work in organisational terms — agents have a role, goal, and backstory; tasks are assigned; a crew executes them. | [02](/docs/02-agentic-frameworks#_4-1-what-it-s-for) |
| CrewAI Flows | CrewAI's deterministic, code-level control layer around crews, for when role-based execution alone is too loose. | [02](/docs/02-agentic-frameworks#_4-1-what-it-s-for) |
| AutoGen | Microsoft's conversational multi-agent framework, now in maintenance mode and superseded by Microsoft Agent Framework. | [02](/docs/02-agentic-frameworks#_5-1-what-it-is-and-its-current-status) |
| Microsoft Agent Framework | The unified successor merging AutoGen and Semantic Kernel; 1.0 reached GA on 2026-04-03. | [02](/docs/02-agentic-frameworks#_5-1-what-it-is-and-its-current-status) |
| maintenance mode | A project receiving only bug and security fixes, with new capability landing elsewhere — a signal not to start new work on it. | [02](/docs/02-agentic-frameworks#_5-1-what-it-is-and-its-current-status) |
| Google ADK | Google's code-first Agent Development Kit, notable for built-in workflow agents and a local dev UI. | [02](/docs/02-agentic-frameworks#_6-1-what-it-s-for) |
| vectorization | Applying an operation across a whole array in compiled code instead of looping in Python. | [03](/docs/03-ml-frameworks-and-libraries#numpy-the-substrate-underneath-everything) |
| broadcasting | NumPy's rule for combining arrays of different but compatible shapes without explicit loops. | [03](/docs/03-ml-frameworks-and-libraries#numpy-the-substrate-underneath-everything) |
| attention mask | The tensor marking which tokens are real and which are padding. Ignoring it silently corrupts embeddings for short inputs in a padded batch. | [03](/docs/03-ml-frameworks-and-libraries#batched-inference-why-padding-turns-n-calls-into-one) |
| masked mean pooling | Averaging token embeddings using only non-padding positions — the correct way to pool a padded batch. | [03](/docs/03-ml-frameworks-and-libraries#batched-inference-why-padding-turns-n-calls-into-one) |
| Model Context Protocol | An open protocol standardising how an application exposes tools, data, and prompts to a model, turning M×N integrations into M+N. | [04](/docs/04-model-context-protocol-mcp#overview) |
| MCP host | The user-facing application (an IDE, a desktop client, a custom runtime) that holds the model and runs one MCP client per connected server. | [04](/docs/04-model-context-protocol-mcp#architecture-hosts-clients-and-servers) |
| JSON-RPC 2.0 | The request/response/notification wire format every MCP exchange uses. | [04](/docs/04-model-context-protocol-mcp#architecture-hosts-clients-and-servers) |
| MCP resource | File-like read-only data a client can pull into context, addressed by URI — distinct from a tool, which performs an action. | [04](/docs/04-model-context-protocol-mcp#building-a-simple-mcp-server) |
| stdio transport | Running an MCP server as a local child process exchanging newline-delimited JSON-RPC over stdin/stdout. | [04](/docs/04-model-context-protocol-mcp#transport-mechanisms-stdio-vs-streamable-http) |
| Streamable HTTP | MCP's transport for remote servers, superseding the deprecated HTTP+SSE transport. | [04](/docs/04-model-context-protocol-mcp#transport-mechanisms-stdio-vs-streamable-http) |
| MRTR | Multi Round-Trip Requests — a server returns `input_required` and the client retries with the answer, replacing server-initiated callbacks. | [04](/docs/04-model-context-protocol-mcp#advanced-multi-round-trip-requests-and-two-features-on-their-way-out) |
| tool poisoning | Hidden instructions embedded in a tool's *description* rather than its output, which the model reads as context with no visible sign in the conversation. | [04](/docs/04-model-context-protocol-mcp#security-considerations) |
| system prompt | An agent's operating contract: role and scope, when to call each tool, the output shape, and what needs human approval. | [05](/docs/05-llm-application-development#system-prompts-the-agent-s-operating-contract) |
| tool use | Giving the model a JSON Schema for a function, letting it decide whether to call it, executing it yourself, and feeding the result back. | [05](/docs/05-llm-application-development#tool-use-function-calling-schemas) |
| structured output | Constraining decoding so the response is guaranteed to match a schema, rather than asking for JSON in prose and hoping. | [05](/docs/05-llm-application-development#structured-output) |
| context window | The hard ceiling on history plus retrieved documents plus tool schemas plus response, all in one call. | [05](/docs/05-llm-application-development#context-windows) |
| lost in the middle | The tendency of a model to attend poorly to material buried in the middle of a long context. | [05](/docs/05-llm-application-development#context-windows) |
| prompt caching | Letting the provider skip re-processing a prefix it has already seen. A prefix match — any change invalidates everything after it. | [05](/docs/05-llm-application-development#prompt-caching) |
| RAG | Retrieval-augmented generation — fetching relevant text at request time so the model reasons over supplied facts instead of memorised ones. | [05](/docs/05-llm-application-development#retrieval-augmented-generation-rag-as-an-agent-capability) |
| classic RAG | Retrieval that runs unconditionally before every generation. Contrast with agentic RAG, where the model decides when to retrieve. | [05](/docs/05-llm-application-development#rag-as-an-agent-tool-not-a-fixed-pipeline) |
| naive RAG | The same thing as classic RAG: retrieval fired before every generation, with no decision about whether it was needed. | [05](/docs/05-llm-application-development#rag-as-an-agent-tool-not-a-fixed-pipeline) |
| agentic RAG | Retrieval modelled as a tool the model chooses to call, letting it skip retrieval, issue several queries, or reformulate a failed one. | [05](/docs/05-llm-application-development#rag-as-an-agent-tool-not-a-fixed-pipeline) |
| chunking | Splitting source documents into windows small enough to embed precisely but large enough to keep local context. | [05](/docs/05-llm-application-development#why-rag-and-where-it-fits-an-agent) |
| hybrid retrieval | Combining dense vector similarity with sparse lexical search, because vector-only misses exact identifiers and lexical-only misses paraphrase. | [05](/docs/05-llm-application-development#why-rag-and-where-it-fits-an-agent) |
| reranking | Retrieving a wide candidate set cheaply, then reordering it with a stronger model to pick the few that enter the prompt. | [05](/docs/05-llm-application-development#why-rag-and-where-it-fits-an-agent) |
| grounded generation | Instructing the model to answer only from supplied context, cite sources, and say "I don't know" rather than fill gaps from memory. | [05](/docs/05-llm-application-development#why-rag-and-where-it-fits-an-agent) |
| faithfulness | Whether an answer's claims are actually supported by the retrieved documents — distinct from whether the answer is correct. | [05](/docs/05-llm-application-development#evaluating-agentic-llm-behavior) |
| LLM-as-judge | Using a second model call to score outputs against a rubric. Prone to position, verbosity, and self-preference bias. | [05](/docs/05-llm-application-development#evaluating-agentic-llm-behavior) |
| API-first | Designing and agreeing the contract before writing the implementation, and treating that contract as the reviewable artifact. | [06](/docs/06-api-design-for-ai-services#api-first-design-principles-for-ai-agent-endpoints) |
| Server-Sent Events | A one-way HTTP streaming format; the near-universal default for streaming tokens, simpler and more proxy-tolerant than WebSockets. | [06](/docs/06-api-design-for-ai-services#sync-vs-streaming-api-patterns) |
| chunked transfer encoding | The HTTP/1.1 mechanism letting a response body stream without a known length up front. | [06](/docs/06-api-design-for-ai-services#why-sse-behaves-the-way-it-does-wire-level-http) |
| backpressure | Flow control that stops a fast producer overwhelming a slow consumer — why you never buffer a whole generated response. | [06](/docs/06-api-design-for-ai-services#why-sse-behaves-the-way-it-does-wire-level-http) |
| session-resource design | Modelling a conversation as a first-class server-owned resource with its own ID and lifecycle, rather than resending history each call. | [06](/docs/06-api-design-for-ai-services#designing-endpoints-around-sessions-vs-stateless-calls) |
| prompt versioning | Treating prompts as version-controlled, reviewed, rollback-able artifacts, with the version logged alongside every response. | [06](/docs/06-api-design-for-ai-services#versioning-and-backward-compatibility-for-models-and-prompts) |
| soft breaking change | A materially different model or prompt behind an unchanged schema — the shape holds, the behaviour distribution shifts. | [06](/docs/06-api-design-for-ai-services#versioning-and-backward-compatibility-for-models-and-prompts) |
| tokens per minute | The correct rate-limit meter for LLM-backed APIs, since one large-context call can cost as much as fifty small ones. | [06](/docs/06-api-design-for-ai-services#rate-limiting-and-cost-control-for-llm-backed-apis) |
| idempotency key | A stable key per logical operation so a retry returns the cached result instead of re-running a side effect. | [06](/docs/06-api-design-for-ai-services#idempotency-and-retry-design-for-agentic-tool-calls) |
| golden set | A fixed set of input/expected-behaviour pairs re-run on every prompt or model change to catch drift. | [07](/docs/07-software-engineering-practices-for-ai#testing-strategies-for-non-deterministic-llm-systems) |
| circuit breaker | After N consecutive failures, short-circuiting calls to a failing provider for a cooldown instead of continuing to hammer it. | [07](/docs/07-software-engineering-practices-for-ai#application-resiliency-retries-circuit-breakers-fallback-models-graceful-degradation) |
| graceful degradation | Falling back to a clearly-labelled reduced-functionality mode when no model is reachable, rather than hanging or erroring opaquely. | [07](/docs/07-software-engineering-practices-for-ai#application-resiliency-retries-circuit-breakers-fallback-models-graceful-degradation) |
| dead-letter queue | Where events that repeatedly fail processing go, so one poisoned message doesn't block the queue. | [08](/docs/08-system-and-data-architecture-patterns#event-driven-architecture-for-agent-orchestration) |
| durable execution | Checkpointing and replaying a long-running workflow so a mid-run crash resumes rather than restarting. | [08](/docs/08-system-and-data-architecture-patterns#durable-execution-for-long-running-agents) |
| pgvector | A Postgres extension for vector search, keeping vectors beside relational data with no extra service to operate. | [08](/docs/08-system-and-data-architecture-patterns#leveraging-managed-services-and-platforms-vs-self-hosting) |
| adaptive thinking | Reasoning mode where the model decides when and how much to think, replacing a caller-set token budget. | [09](/docs/09-state-of-the-market#_1-1-anthropic-—-the-claude-5-family) |
| pinned dateless model ID | A model ID with no date suffix that still pins one specific release rather than floating to the newest. | [09](/docs/09-state-of-the-market#_1-1-anthropic-—-the-claude-5-family) |
| A2A | An open protocol for agent-to-agent discovery and task delegation, governed under the Linux Foundation. | [09](/docs/09-state-of-the-market#_3-2-what-s-real-and-what-s-a-press-release) |
| AGENTS.md | A repo-root file giving coding agents build, test, and boundary instructions. A convention, not a protocol. | [09](/docs/09-state-of-the-market#_3-2-what-s-real-and-what-s-a-press-release) |
| lethal trifecta | Private data + untrusted content + external communication in one session. Any two are usually survivable; all three is an exfiltration path. | [10](/docs/10-running-agents-safely#the-lethal-trifecta) |
| prompt injection | Attacker-controlled text in the model's context that the model treats as instruction. Not patchable the way SQL injection is. | [10](/docs/10-running-agents-safely#prompt-injection-direct-and-indirect) |
| indirect prompt injection | Injection arriving through content the agent retrieves — a document, page, ticket, or tool result — rather than typed by the user. | [10](/docs/10-running-agents-safely#prompt-injection-direct-and-indirect) |
| egress allowlist | Default-deny outbound network policy. The control that most directly cuts the exfiltration leg of the trifecta. | [10](/docs/10-running-agents-safely#egress-allowlists) |
| auto-approval trap | Approving a tool once and putting later calls on a fast path, so a destructive action inherits trust granted for a read. | [10](/docs/10-running-agents-safely#the-auto-approval-trap) |
| Pydantic | The Python library that validates data against type hints and derives JSON Schema from a model — how tool schemas get generated. | [F01](/docs/foundations/F01-python-for-ai-engineering#_1-2-defining-and-validating-a-pydantic-model) |
| decorator | A function wrapping another to add behaviour without changing its source — the machinery behind `@tool` and `@app.post`. | [F01](/docs/foundations/F01-python-for-ai-engineering#_2-1-a-minimal-tool-decorator) |
| I/O-bound | Work dominated by waiting on external systems rather than using CPU. Model calls are I/O-bound, which is why async fits. | [F01](/docs/foundations/F01-python-for-ai-engineering#_3-1-why-model-calls-are-io-bound-not-cpu-bound) |
| semaphore | A concurrency limiter capping how many calls run at once — what keeps a fanned-out agent from tripping rate limits. | [F01](/docs/foundations/F01-python-for-ai-engineering#_3-3-bounding-concurrency-with-a-semaphore) |
| uv | The Python packaging and project tool used throughout this handbook, replacing pip/venv/poetry workflows. | [F01](/docs/foundations/F01-python-for-ai-engineering#_5-packaging-with-uv) |
| Zod | The TypeScript schema library whose definitions convert to JSON Schema — the TS equivalent of the Pydantic tool-schema path. | [F02](/docs/foundations/F02-typescript-for-ai-services#_2-1-defining-a-schema-with-zod) |
| discriminated union | A TypeScript union where a shared literal field lets the compiler narrow which variant is in play — how you type tool-call vs. text results. | [F02](/docs/foundations/F02-typescript-for-ai-services#_3-typing-model-responses-with-discriminated-unions) |
| token | The subword unit a model actually processes. Not a word, and not portable across providers' tokenizers. | [F03](/docs/foundations/F03-inside-the-model#why-a-token-is-not-a-word) |
| byte pair encoding | The tokenization algorithm that iteratively merges the most frequent adjacent pair to build a subword vocabulary. | [F03](/docs/foundations/F03-inside-the-model#byte-pair-encoding-mechanically) |
| self-attention | The mechanism scoring every token position against every other, which is why context cost grows quadratically with length. | [F03](/docs/foundations/F03-inside-the-model#what-self-attention-computes) |
| KV cache | The stored key/value vectors for past tokens, computed once and reused each step. The reason prefix caching is possible at all. | [F03](/docs/foundations/F03-inside-the-model#the-kv-cache-the-bridge-to-prompt-caching) |
| temperature | The scaling applied to logits before softmax, controlling how sharp or flat the sampling distribution is. | [F03](/docs/foundations/F03-inside-the-model#sampling-temperature-top-p-top-k-and-greedy) |
| top-p | Nucleus sampling — keeping the smallest set of tokens whose cumulative probability exceeds p. | [F03](/docs/foundations/F03-inside-the-model#sampling-temperature-top-p-top-k-and-greedy) |
| quantization | Storing and computing weights at lower precision to cut memory and raise throughput, at some cost to quality. | [F03](/docs/foundations/F03-inside-the-model#quantization-practically) |
| LoRA | Fine-tuning by training small low-rank matrices alongside frozen pretrained weights — the cheap middle option between prompting and full fine-tuning. | [F03](/docs/foundations/F03-inside-the-model#prompt-vs-rag-vs-fine-tune) |
| embedding | A vector encoding a piece of text's meaning, such that geometric closeness approximates semantic similarity. | [F04](/docs/foundations/F04-embeddings-and-vector-indexes#embeddings-what-a-vector-actually-encodes) |
| cosine similarity | The dot product normalised by both magnitudes, so it measures angle only. Equivalent to dot product on normalised vectors. | [F04](/docs/foundations/F04-embeddings-and-vector-indexes#dot-product-vs-cosine-similarity) |
| MTEB | A broad embedding benchmark, useful for shortlisting models and misleading if trusted as a ranking for your specific data. | [F04](/docs/foundations/F04-embeddings-and-vector-indexes#reading-a-benchmark-like-mteb-without-over-trusting-it) |
| ANN index | An approximate nearest-neighbour structure that trades exactness for speed, because brute-force search does not scale. | [F04](/docs/foundations/F04-embeddings-and-vector-indexes#ann-index-internals) |
| HNSW | A multi-layer graph index that descends from sparse to dense layers to find neighbours quickly. | [F04](/docs/foundations/F04-embeddings-and-vector-indexes#hnsw-graph-layers-m-and-ef) |
| IVF | An index clustering vectors into coarse cells and searching only the nearest few, controlled by `nprobe`. | [F04](/docs/foundations/F04-embeddings-and-vector-indexes#ivf-coarse-quantization-and-nprobe) |
| product quantization | Compressing vectors by quantizing sub-vectors independently into short codes, trading recall for memory. | [F04](/docs/foundations/F04-embeddings-and-vector-indexes#product-quantization-compressing-vectors) |
| recall@k | The fraction of the true top-k neighbours an approximate index actually returns — the number to measure on your own data. | [F04](/docs/foundations/F04-embeddings-and-vector-indexes#measuring-recall-on-your-own-data) |
| post-filtering | Applying a metadata filter after the vector search, which can silently return fewer than k results. | [F04](/docs/foundations/F04-embeddings-and-vector-indexes#metadata-filtering-pre-filtering-vs-post-filtering) |
| structure-aware chunking | Splitting along a document's own boundaries — headings, tables, code blocks — instead of a fixed character count. | [F05](/docs/foundations/F05-document-ingestion-and-index-freshness#chunk-boundary-strategy) |
| incremental re-indexing | Detecting which source documents changed and updating only those, rather than rebuilding the whole index. | [F05](/docs/foundations/F05-document-ingestion-and-index-freshness#incremental-re-indexing) |
| index staleness | The gap between what the index reflects and what the source now says — including deleted documents an agent will keep citing. | [F05](/docs/foundations/F05-document-ingestion-and-index-freshness#staleness-and-near-duplicate-documents) |
| OAuth 2.1 | The consolidated OAuth profile requiring PKCE for all clients and dropping the implicit and password grants. MCP authorization is built on it. | [F06](/docs/foundations/F06-auth-identity-and-secrets#oauth-2-1-versus-oauth-2-0) |
| PKCE | Proof Key for Code Exchange — stops an intercepted authorization code being redeemed by anyone but the client that requested it. | [F06](/docs/foundations/F06-auth-identity-and-secrets#oauth-2-1-versus-oauth-2-0) |
| resource indicators | The `resource` parameter (RFC 8707) telling the authorization server which server a token is for, so it cannot be replayed elsewhere. | [F06](/docs/foundations/F06-auth-identity-and-secrets#the-mcp-authorization-model) |
| CIMD | Client ID Metadata Document — a self-hosted HTTPS URL serving as a portable client ID, now preferred over Dynamic Client Registration. | [F06](/docs/foundations/F06-auth-identity-and-secrets#client-registration) |
| JWKS | The published, rotating set of public keys used to verify a token's signature without a shared secret. | [F06](/docs/foundations/F06-auth-identity-and-secrets#tokens-jwts-and-validation) |
| workload identity | A short-lived credential issued by the platform to running compute, replacing long-lived static API keys. | [F06](/docs/foundations/F06-auth-identity-and-secrets#machine-to-machine-authentication) |
| confused deputy | A privileged actor using its own broad authority on behalf of a less-privileged caller, without scoping to that caller's permissions. | [F06](/docs/foundations/F06-auth-identity-and-secrets#the-confused-deputy-problem) |
| multi-stage build | A Dockerfile where only the final stage ships, keeping build-only dependencies out of the runtime image. | [F07](/docs/foundations/F07-containers-and-deployment#docker-images-for-python-ai-services) |
| readiness probe | The check deciding whether a container should receive traffic — distinct from liveness, which asks only whether it is alive. | [F07](/docs/foundations/F07-containers-and-deployment#health-versus-readiness) |
| OOM kill | The runtime terminating a process that exceeded its memory limit, with no application exception and no stack trace. | [F07](/docs/foundations/F07-containers-and-deployment#configuration-secrets-and-resource-limits) |
| graceful shutdown | Draining in-flight requests between SIGTERM and SIGKILL — which matters more when a request is a minutes-long agent run. | [F07](/docs/foundations/F07-containers-and-deployment#graceful-shutdown) |
| span | A single timed unit of work in a trace, with a name, timing, attributes, and a parent. | [F08](/docs/foundations/F08-observability-and-tracing#why-flat-logging-breaks-down-for-agent-systems) |
| GenAI semantic conventions | OpenTelemetry's standard span names, attributes, and metrics for model, tool, and agent calls. Still Development status, not stable. | [F08](/docs/foundations/F08-observability-and-tracing#opentelemetry-and-the-genai-semantic-conventions) |
| trace-to-eval linkage | Turning a flagged production trace into a regression case in the eval suite. | [F08](/docs/foundations/F08-observability-and-tracing#trace-to-eval-linkage) |
