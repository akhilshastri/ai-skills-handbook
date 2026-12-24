---
description: "The Python features AI frameworks lean on: type hints, Pydantic v2, decorators, asyncio, uv and pytest, for developers who already write Python."
---

# Python for AI Engineering

## Overview

Every Python-based tool in this handbook — LangGraph, LangChain, CrewAI, Google ADK, the MCP Python SDK, FastAPI — leans on a small set of language features far more heavily than a typical backend codebase does. Type hints stop being documentation and become the source of truth that `@tool` decorators, MCP servers, and structured-output APIs read at runtime. Decorators stop being a convenience and become the primary way you register a function as a tool or a route. `async`/`await` stops being an optional performance knob and becomes mandatory, because a model call is a long wait on a socket, and an agent that fans out ten tool calls sequentially is ten times slower than it needs to be for no reason. This doc is not a Python tutorial — it assumes you already write Python fluently. It's a tour of the specific mechanisms this stack assumes you already have, so that the `@tool` decorators and `async def` functions you'll meet in every other chapter stop looking like magic.

## What you'll be able to do after this doc

- Read `model_json_schema()` output and explain why a Pydantic model, not a docstring, is what a framework actually sends to an LLM as a tool definition.
- Write a decorator (and a decorator factory) from scratch, well enough to explain what `@tool`, `@mcp.tool()`, and `@app.post("/path")` are doing under the hood.
- Explain why model calls are I/O-bound, use `asyncio.gather` to run tool calls in parallel, and bound that concurrency with a semaphore so you don't blow through a provider's rate limit.
- Spot a blocking call hidden inside an `async def` function and fix it.
- Explain what a generator and a context manager are actually doing under `yield` and `with`, and why both sit underneath streaming responses and reliable cleanup.
- Scaffold, install, and run a Python project with `uv` the way the handbook's MCP chapter does.
- Write pytest fixtures, parametrized tests, and a mocked model client to test agent *behavior* deterministically, even though the model itself isn't deterministic.

---

## 1. Type hints and Pydantic v2

### 1.1 Type hints as a runtime contract

In most Python code, type hints are advisory — a linter or IDE reads them, but nothing stops you from ignoring them at runtime. In this stack, that's no longer true in three specific places you'll hit constantly:

- A `@tool`-decorated function's type hints get **inspected at runtime** and turned into the JSON Schema a model sees describing what arguments the tool accepts.
- An MCP server's `@mcp.tool()` functions work the same way — the server introspects the signature to build the `tools/list` response a client receives.
- A structured-output request (docs/05 covers the LLM-facing side of this) needs a schema to hand the model; that schema almost always comes from a Pydantic model's fields, not hand-written JSON.

Type hints, in other words, are read by code you didn't write, not just by you. That's the shift to internalize before anything else in this doc.

### 1.2 Defining and validating a Pydantic model

Pydantic v2's `BaseModel` turns type-hinted class attributes into a schema that validates, coerces, and defaults data at runtime — not just at type-check time.

```python
from pydantic import BaseModel, Field, field_validator

class SearchDocsArgs(BaseModel):
    """Arguments for the search_docs tool."""

    query: str = Field(description="The search query text")
    max_results: int = Field(default=5, ge=1, le=20)

    @field_validator("query")
    @classmethod
    def query_not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("query must not be blank")
        return value
```

```python
>>> SearchDocsArgs(query="rate limits")
SearchDocsArgs(query='rate limits', max_results=5)

>>> SearchDocsArgs(query="  ")
ValidationError: 1 validation error for SearchDocsArgs
query
  Value error, query must not be blank [type=value_error, ...]
```

Two things matter here that don't have a close equivalent in a plain dataclass: `Field(...)` attaches metadata (a description, bounds) that survives into the schema, and `@field_validator` runs custom logic during construction, not after the fact.

### 1.3 From model to JSON Schema

`model_json_schema()` is the method that turns section 1.2's class into the dict that actually crosses a wire:

```python
>>> SearchDocsArgs.model_json_schema()
{
    "description": "Arguments for the search_docs tool.",
    "properties": {
        "query": {"description": "The search query text", "title": "Query", "type": "string"},
        "max_results": {"default": 5, "maximum": 20, "minimum": 1, "title": "Max Results", "type": "integer"},
    },
    "required": ["query"],
    "title": "SearchDocsArgs",
    "type": "object",
}
```

This dict — nearly verbatim — is what ends up in the `tools` array of a model API call, what an MCP server returns from `tools/list`, and what a structured-output request sends as the target schema. When you write a plain function with type hints and decorate it with `@tool` instead of writing a Pydantic model explicitly, the decorator is doing this same conversion for you behind the scenes, inferring a model from the signature. That's why type hints on a tool function aren't optional style — they're the only source the framework has for what the LLM is told about that tool's arguments.

```mermaid
flowchart LR
    A[Function type hints] --> B[Pydantic BaseModel]
    B --> C["model_json_schema()"]
    C --> D[Tool definition sent to the model]
    C --> E[MCP tools/list response]
    C --> F[Structured-output target schema]
```

::: tip
If a tool call from a model is failing validation in a confusing way, print `YourArgsModel.model_json_schema()` and compare it against what the model actually sent. Nine times out of ten the schema doesn't say what you think it says — a missing `description`, a wrong `default`, or a field that's `Optional` when it shouldn't be.
:::

---

## 2. Decorators

### 2.1 A minimal tool decorator

A decorator is just a function that takes a function and returns a (usually wrapped) function. Here's a stripped-down version of what `@tool` and `@mcp.tool()` are actually doing, using `inspect` to read the signature:

```python
import inspect
from functools import wraps

def tool(fn):
    """A minimal stand-in for @tool / @mcp.tool()."""
    signature = inspect.signature(fn)
    properties = {
        name: {"type": "string"}  # a real implementation maps Python types to JSON Schema types
        for name in signature.parameters
    }

    @wraps(fn)
    def wrapper(*args, **kwargs):
        return fn(*args, **kwargs)

    wrapper.tool_schema = {
        "name": fn.__name__,
        "description": (fn.__doc__ or "").strip(),
        "parameters": {"type": "object", "properties": properties},
    }
    return wrapper

@tool
def get_weather(city: str) -> str:
    """Look up the current weather for a city."""
    return f"It's sunny in {city}."
```

```python
>>> get_weather.tool_schema
{'name': 'get_weather', 'description': 'Look up the current weather for a city.',
 'parameters': {'type': 'object', 'properties': {'city': {'type': 'string'}}}}
```

`get_weather` still behaves exactly like `get_weather` — you can call it, and `get_weather.__name__` still says `"get_weather"` rather than `"wrapper"`. That's what `@wraps(fn)` buys you: without it, the wrapped function would lose its original name, docstring, and signature, which would break any framework code (or debugger) that inspects it afterward.

### 2.2 Decorator factories

`@app.post("/v1/chat/stream")` and `@route("/v1/chat")` take an argument, which means they aren't decorators themselves — they're functions that *return* a decorator. This is a **decorator factory**: an extra layer of function nesting.

```python
ROUTES: dict[str, object] = {}

def route(path: str):
    def decorator(fn):
        ROUTES[path] = fn
        return fn
    return decorator

@route("/v1/chat")
def chat_handler(request):
    ...
```

Reading this bottom-up: `route("/v1/chat")` runs first and returns `decorator`; *that* function is what actually gets applied to `chat_handler`. Once you can trace that chain, `@app.post("/v1/chat/stream")` in docs/06's FastAPI example and `@mcp.tool()` in docs/04's MCP server stop being framework magic and become an application of the exact pattern above.

---

## 3. Async and await for IO-bound work

### 3.1 Why model calls are IO-bound, not CPU-bound

A model API call spends almost all of its wall-clock time waiting — for a TCP connection, for the provider's servers to generate tokens, for bytes to arrive over the socket. The CPU on your side is idle for nearly that entire span. That's the definition of an **IO-bound** workload, and it's why `async`/`await` — which lets a single thread juggle many in-flight waits — is the right tool, rather than multiprocessing or extra threads, which exist to work around CPU-bound bottlenecks that don't apply here.

### 3.2 Parallel tool calls with asyncio.gather

When an agent's turn requires calling three independent tools, doing so sequentially wastes two of the three waits. `asyncio.gather` runs a group of coroutines concurrently and returns their results, in order, once all of them finish.

```python
import asyncio
import httpx

async def call_tool(client: httpx.AsyncClient, name: str, args: dict) -> dict:
    response = await client.post(f"https://internal/tools/{name}", json=args)
    return response.json()

async def run_tool_calls(calls: list[dict]) -> list[dict]:
    async with httpx.AsyncClient() as client:
        return await asyncio.gather(
            *(call_tool(client, c["name"], c["args"]) for c in calls)
        )
```

### 3.3 Bounding concurrency with a semaphore

Agents fan out: a single turn might trigger five, ten, or fifty tool calls or sub-agent invocations. Scheduling all of them with `gather` is easy — but if enough of them are model calls against the same provider, you'll hit a requests-per-minute limit fast. An `asyncio.Semaphore` caps how many coroutines can hold the resource (an in-flight call) at once, independent of how many are scheduled.

```python
sem = asyncio.Semaphore(5)  # at most 5 in-flight model calls at a time

async def call_model_bounded(prompt: str) -> str:
    async with sem:
        return await call_model(prompt)

results = await asyncio.gather(*(call_model_bounded(p) for p in prompts))
```

Every coroutine still gets scheduled immediately; `async with sem` is what makes the sixth one wait for a slot to free up before it actually sends its request.

```mermaid
sequenceDiagram
    participant Agent
    participant Sem as Semaphore(2)
    participant C1 as call 1
    participant C2 as call 2
    participant C3 as call 3

    Agent->>Sem: gather(call_1, call_2, call_3)
    Sem->>C1: acquire, run
    Sem->>C2: acquire, run
    Note over Sem,C3: call_3 waits — no free slot
    C1-->>Sem: release
    Sem->>C3: acquire, run
    C2-->>Agent: result
    C3-->>Agent: result
```

### 3.4 The blocking call trap

Putting `async def` in front of a function does not make the code inside it non-blocking. A synchronous HTTP call inside an `async def` still blocks — but now it blocks the *entire event loop*, freezing every other in-flight coroutine, not just the current one.

```python
async def bad_call_model(prompt: str) -> str:
    return requests.post(url, json={"prompt": prompt}).json()  # blocks the whole loop
```

::: warning
This is the single most common async bug in agent code: one synchronous SDK call, one `requests.get`, one blocking file read, buried inside an `async def`, silently serializing everything that was supposed to run concurrently. There's no error — just concurrency that quietly stops happening.
:::

The fix is either an async-native client (`httpx.AsyncClient`, an SDK's async client) or, when you're stuck with a synchronous call, pushing it to a worker thread so it doesn't block the loop:

```python
async def call_blocking_sdk(prompt: str) -> str:
    return await asyncio.to_thread(sync_model_client.generate, prompt)
```

---

## 4. Generators, iterators, and context managers

### 4.1 Generators as the machinery behind streaming

A generator function — one that uses `yield` instead of `return` — produces values lazily, one at a time, without ever holding the full sequence in memory. This is the exact mechanism underneath a streamed model response: tokens arrive one chunk at a time, and a generator lets you process each as it lands instead of waiting for the whole response to accumulate first.

```python
def stream_tokens(response_iter):
    for chunk in response_iter:
        yield chunk.text

for token in stream_tokens(raw_stream):
    print(token, end="", flush=True)
```

The same idea extended with `async for` and `async def` gives you an **async generator**, which is what a real async streaming client hands you:

```python
async def stream_tokens_async(response_iter):
    async for chunk in response_iter:
        yield chunk.text
```

docs/06 owns the wire format this eventually rides on (SSE); this section is only about the language mechanism that makes "process a response as it arrives" possible in the first place.

### 4.2 Context managers and guaranteed cleanup

A context manager — anything usable with `with` or `async with` — guarantees that cleanup code runs even if an exception is raised in between. That matters specifically for a partially-consumed model stream: if it errors out halfway through, the underlying connection still has to close.

```python
from contextlib import asynccontextmanager

@asynccontextmanager
async def model_session():
    client = AsyncModelClient()
    try:
        yield client
    finally:
        await client.close()

async def main():
    async with model_session() as client:
        async for token in client.stream("Hello"):
            print(token, end="")
```

`@asynccontextmanager` turns a generator function with exactly one `yield` into a context manager: everything before `yield` is setup, everything after (in the `finally`) is guaranteed teardown, whether the body of the `with` block succeeded or raised.

---

## 5. Packaging with uv

### 5.1 The core commands

`uv`, from Astral, consolidates what used to be several separate tools (pip, pip-tools, pipx, poetry, pyenv) into one fast binary, driven by `pyproject.toml` and a `uv.lock` lockfile.

```bash
uv init my-agent-service
cd my-agent-service
uv add pydantic httpx "mcp[cli]"
uv run server.py
```

`uv init` scaffolds a `pyproject.toml`; `uv add` resolves and records a dependency (updating both `pyproject.toml` and `uv.lock`); `uv run` executes a script inside the project's environment.

### 5.2 Why uv run is the whole install step

`uv run` doesn't assume an environment already exists — it syncs the environment to match the lockfile first, then executes. That's why docs/04's MCP server launch command works as a single line with no separate install step:

```bash
claude mcp add support-tools -- uv run --directory C:\path\to\support-tools server.py
```

Whatever invokes that command doesn't need to have run `uv add` or activated a virtualenv beforehand — `uv run` resolves the environment on demand, which is exactly the property you want for a command another program shells out to.

---

## 6. Testing non-deterministic code with pytest

An agent's output text isn't deterministic, so asserting on exact model output is a losing game — that's what docs/07's eval strategy section is for. What *is* testable deterministically: which tool got called, how many times, with what arguments, and how your code reacts when the model client raises. This section is the mechanical pytest layer underneath that distinction.

### 6.1 Fixtures for reusable setup

A fixture is a function pytest injects into a test by matching parameter names — the standard way to hand a test a fake dependency without repeating setup code in every test.

```python
import pytest

class FakeModelClient:
    def generate(self, prompt: str) -> str:
        return "mocked response"

@pytest.fixture
def fake_model_client():
    return FakeModelClient()

def test_agent_uses_model(fake_model_client):
    result = run_agent("hello", client=fake_model_client)
    assert "mocked" in result
```

### 6.2 One test, many cases with parametrize

`pytest.mark.parametrize` runs the same test body once per set of supplied arguments, which is the right shape for "given this input, the agent should pick this tool" style assertions.

```python
@pytest.mark.parametrize("prompt,expected_tool", [
    ("what's the weather in Austin?", "get_weather"),
    ("search the docs for API keys", "search_docs"),
])
def test_agent_picks_right_tool(prompt, expected_tool, fake_model_client):
    result = run_agent(prompt, client=fake_model_client)
    assert result.tool_called == expected_tool
```

### 6.3 Mocking a model client

`monkeypatch` (a built-in pytest fixture) swaps an attribute for the duration of a test, which is enough to simulate a flaky model client without touching a real API.

```python
def test_agent_retries_on_timeout(monkeypatch):
    calls = {"count": 0}

    def flaky_generate(prompt: str) -> str:
        calls["count"] += 1
        if calls["count"] < 2:
            raise TimeoutError("model unavailable")
        return "ok"

    monkeypatch.setattr(real_client, "generate", flaky_generate)
    assert run_agent_with_retry("hi") == "ok"
    assert calls["count"] == 2
```

Notice what's being asserted: not the exact text of a model response, but the *behavior* of the code around it — retry count, which tool fired, how many arguments were passed. That's the boundary between what pytest mechanics can verify and what an LLM-as-judge eval (docs/05, docs/07) is for.

---

## Where this shows up in the handbook

- `docs/02-agentic-frameworks.md` — `@tool` decorators, `bind_tools`, and AutoGen's `async def` / `on_messages` agent code all assume sections 1–3 of this doc.
- `docs/04-model-context-protocol-mcp.md` — the `@mcp.tool()` decorator (section 2) and the `uv run --directory ... server.py` launch command (section 5) are used directly.
- `docs/05-llm-application-development.md` — tool-use schemas and structured-output requests both start from a Pydantic model's `model_json_schema()` (section 1).
- `docs/06-api-design-for-ai-services.md` — the FastAPI `@app.post` SSE-streaming example combines a decorator factory (section 2) with an async generator (section 4).
- `docs/07-software-engineering-practices-for-ai.md` — the pytest patterns in section 6 are the mechanical layer underneath that chapter's discussion of testing and evaluating non-deterministic systems.

Four foundations docs continue directly from this one:

- [F09 — Python Web Frameworks](./F09-python-web-frameworks.md) — where the decorators of section 2 and the async rules of section 3 become FastAPI, Django, Flask, and Streamlit.
- [F11 — Python Internals & Interview Scenarios](./F11-python-internals-and-interview-scenarios.md) — the CPython runtime underneath everything here: what a decorator's closure captures, what the GIL actually serialises, and why a worker's memory grows.
- [F12 — Python vs JavaScript/TypeScript](./F12-python-vs-javascript-typescript.md) — the same concepts side by side with the TypeScript half of this stack.
- [F13 — The Python Package Toolbelt](./F13-python-package-toolbelt.md) — the packages that surround this language core in a real service.

## Sources & further reading

- [Models — Pydantic](https://pydantic.dev/docs/validation/latest/concepts/models/) — official Pydantic v2 docs for `BaseModel`, validation, and `Field`.
- [JSON Schema — Pydantic](https://pydantic.dev/docs/validation/latest/concepts/json_schema/) — official docs for `model_json_schema()`, referenced in section 1.3.
- [Coroutines and tasks — Python docs](https://docs.python.org/3/library/asyncio-task.html) — official asyncio docs covering `async`/`await` and `asyncio.gather`, referenced in section 3.
- [uv — Astral Docs](https://docs.astral.sh/uv/) — official documentation home for `uv`, referenced in section 5.
- [How to use fixtures — pytest docs](https://docs.pytest.org/en/stable/how-to/fixtures.html) — official pytest fixture documentation, referenced in section 6.1.
- [How to parametrize fixtures and test functions — pytest docs](https://docs.pytest.org/en/stable/how-to/parametrize.html) — official docs for `pytest.mark.parametrize`, referenced in section 6.2.

## Hands-on project idea

Build a tiny two-tool "agent" module with no LLM involved yet: a `search_docs` tool and a `get_weather` tool, each defined as a Pydantic `BaseModel` for its arguments plus a plain function. Write a decorator (from scratch, per section 2.1) that registers each function and its `model_json_schema()` output into a `TOOLS` dict. Then write an async `run_tools(calls: list[dict])` function that executes a batch of tool calls concurrently with `asyncio.gather`, bounded by a `Semaphore(3)`. Finally, write pytest tests: a fixture providing fake tool inputs, a `parametrize`d test asserting the right tool schema is produced for each tool, and one test that deliberately makes a "tool" raise and asserts your error handling doesn't crash the whole batch. When it's working, print each tool's `model_json_schema()` and confirm it's a shape you'd be comfortable handing to a real model API.
