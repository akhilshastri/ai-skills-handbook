---
description: "FastAPI, Django, Flask and Streamlit for AI services: WSGI vs ASGI, streaming, keeping model weights loaded, worker sizing and how to choose."
---

# Python Web Frameworks: FastAPI, Django, Flask & Streamlit

## Overview

An AI service is a web service. Whatever clever agent loop sits at the centre, something has to accept an HTTP request, hold a connection open while a model generates tokens, keep multi-gigabyte weights resident without loading them once per request, and not fall over when fifty users arrive at once. That job belongs to a framework, and the four here cover the range you will actually meet: FastAPI for the API in front of a model, Django when the AI feature is one part of a real product with users and an admin, Flask when the service is genuinely small or already exists, and Streamlit when the deliverable is a demo your stakeholders can click. The choice looks like a matter of taste and mostly is not — it is decided by one mechanical question, WSGI or ASGI, and by whether your handler blocks. This doc is about those mechanisms. `docs/06` owns API *design* — the streaming contract, versioning, idempotency — and this doc links there rather than repeating it.

## Prerequisites

Only if these are unfamiliar:

- [F01 — Python for AI Engineering](./F01-python-for-ai-engineering.md) — decorators as a registration API, `async`/`await`, and the blocking-call trap. Sections 2 and 3 are load-bearing here.
- [F11 — Python Internals & Interview Scenarios](./F11-python-internals-and-interview-scenarios.md) — only for section 6, where worker processes and copy-on-write memory decide how many replicas fit on a box.

## What you'll be able to do after this doc

- Say what WSGI and ASGI actually are, and predict from the interface alone how a framework will behave when a handler waits ninety seconds on a model.
- Choose `def` or `async def` for a FastAPI path operation deliberately, and explain which one silently serialises your service when you get it wrong.
- Load a model once per process with a `lifespan` handler instead of once per request.
- Use Django's async ORM without tripping `SynchronousOnlyOperation`, and know which parts still have no async story.
- Explain why an `async def` view in Flask does not increase how many requests Flask can serve.
- Build a Streamlit app that doesn't reload its model on every keystroke, and articulate exactly why it is not a production service.
- Size worker processes for a service that holds model weights in memory, rather than copying a `--workers 4` from a blog post.

---

## 1. The real question is WSGI or ASGI

### 1.1 Two interfaces, two different worlds

Every Python web framework is, underneath, a callable conforming to one of two specifications. Everything else — routing, templating, dependency injection — is convenience layered on top.

**WSGI** ([PEP 3333](https://peps.python.org/pep-3333/), Final) is synchronous. The application is a callable taking two positional arguments and returning an iterable of bytestrings:

```python
def application(environ, start_response):
    start_response("200 OK", [("Content-Type", "text/plain")])
    return [b"hello"]
```

**ASGI** is asynchronous. The application is a coroutine taking three arguments — a `scope` dict describing the connection, and two awaitable callables for receiving and sending event dictionaries:

```python
async def application(scope, receive, send):
    await send({"type": "http.response.start", "status": 200,
                "headers": [(b"content-type", b"text/plain")]})
    await send({"type": "http.response.body", "body": b"hello"})
```

The ASGI spec is explicit that it exists because WSGI's "design is irrevocably tied to the HTTP-style request/response cycle" — which is exactly the assumption a streaming AI endpoint breaks.

### 1.2 Why this decides everything for an AI workload

Under WSGI, one worker handles one request/response cycle. A handler waiting ninety seconds for a model to finish generating is a worker doing nothing for ninety seconds. Concurrency comes only from having more workers or threads, and each one costs memory — which is the expensive resource when your process holds model weights.

Under ASGI, a coroutine awaiting a model response yields the event loop to every other in-flight request. One process handles hundreds of concurrent waits, because waiting is nearly free.

```mermaid
flowchart TD
    subgraph WSGI["WSGI — one worker, one request"]
        W1["Worker 1"] --> WA["Model call<br/>90s of doing nothing"]
        W2["Worker 2"] --> WB["Model call<br/>90s of doing nothing"]
        W3["Request 3"] --> WC["QUEUED<br/>no worker free"]
    end
    subgraph ASGI["ASGI — one loop, many awaits"]
        E["Event loop<br/>single process"] --> EA["await model 1"]
        E --> EB["await model 2"]
        E --> EC["await model 3"]
        E --> ED["...await model 200"]
    end

    classDef bad fill:#fde2e2,stroke:#c0392b,color:#3d1210
    classDef good fill:#d4f4dd,stroke:#2d7a4a,color:#0f2e1d
    classDef neutral fill:#dbeafe,stroke:#2563eb,color:#0f2444
    class W1,W2,W3 neutral
    class WA,WB,WC bad
    class E neutral
    class EA,EB,EC,ED good
```

This is why FastAPI is the default for AI APIs and why it is not fashion. A model call is the longest wait in ordinary software, and ASGI is the interface built for long waits.

| | WSGI | ASGI |
|---|---|---|
| Spec | PEP 3333 | ASGI spec |
| Callable | `app(environ, start_response)` | `async app(scope, receive, send)` |
| Frameworks here | Flask, Django (default), Streamlit | FastAPI, Django (ASGI mode) |
| Long model call | Ties up a worker | Yields the loop |
| WebSockets | Not supported | First-class |
| Server | gunicorn, uWSGI | uvicorn, hypercorn, granian |

---

## 2. FastAPI

### 2.1 What it actually is

FastAPI is Starlette for the web layer plus Pydantic for validation — worth knowing because it means everything F01 taught about `model_json_schema()` applies directly. Your request model *is* your validation, *is* your OpenAPI schema, *is* your editor completion. One declaration, four jobs.

```python
from fastapi import FastAPI
from pydantic import BaseModel, Field

class ChatRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=8000)
    max_tokens: int = Field(default=1024, ge=1, le=4096)

app = FastAPI()

@app.post("/v1/chat")
async def chat(request: ChatRequest) -> dict[str, str]:
    return {"text": await call_model(request.prompt, request.max_tokens)}
```

An invalid body never reaches your function — Pydantic rejects it with a 422 and a field-level error. That is the same machinery from F01 §1.3, wired into the request path.

### 2.2 `def` versus `async def` — the trap that matters

This is the single most consequential line of code in a FastAPI service, and the docs are precise about it: when you declare a path operation with normal `def` instead of `async def`, **it is run in an external threadpool that is then awaited**, instead of being called directly.

So both work, and they fail in opposite directions:

```python
@app.post("/blocking-ok")
def sync_handler(req: ChatRequest):
    return blocking_sdk.generate(req.prompt)      # fine — runs in the threadpool

@app.post("/broken")
async def async_handler(req: ChatRequest):
    return blocking_sdk.generate(req.prompt)      # DISASTER — blocks the whole loop

@app.post("/best")
async def correct_handler(req: ChatRequest):
    return await async_sdk.generate(req.prompt)   # correct — yields the loop
```

The middle one is the bug. It has no error, no warning, and no symptom in development with one user. In production it converts your concurrent service into a serial one, because every other request on that process is frozen while the blocking call runs.

```mermaid
flowchart TD
    A["Your path operation"] --> B{"Declared how?"}
    B -- "def" --> C["Runs in FastAPI's threadpool<br/>Blocking is contained.<br/>Bounded by threadpool size."]
    B -- "async def" --> D{"Is everything inside<br/>actually awaited?"}
    D -- yes --> E["Correct.<br/>Full event-loop concurrency."]
    D -- "no, one blocking call" --> F["Event loop FROZEN.<br/>Every concurrent request stalls.<br/>No error is raised."]
    F --> G["Fix: await an async client,<br/>or asyncio.to_thread(...),<br/>or just use def"]

    classDef question fill:#fef3c7,stroke:#d97706,color:#3d2a05
    classDef ok fill:#dbeafe,stroke:#2563eb,color:#0f2444
    classDef best fill:#d4f4dd,stroke:#2d7a4a,color:#0f2e1d
    classDef bad fill:#fde2e2,stroke:#c0392b,color:#3d1210
    classDef fix fill:#ede9fe,stroke:#7c3aed,color:#2a1a4d
    class A ok
    class B,D question
    class C ok
    class E best
    class F bad
    class G fix
```

The decision rule: `async def` plus an async client is best. `def` is a perfectly respectable second choice when your SDK is synchronous — FastAPI will keep it off the loop for you. The only wrong answer is `async def` wrapped around blocking code.

### 2.3 Dependency injection

`Depends` builds a graph of callables resolved per request, deduplicated within a request, with cleanup after the response. It is where auth, database sessions, rate limiting, and request-scoped tracing belong.

```python
from typing import Annotated
from fastapi import Depends, Header, HTTPException

async def get_tenant(x_api_key: Annotated[str, Header()]) -> str:
    tenant = await lookup_tenant(x_api_key)
    if tenant is None:
        raise HTTPException(status_code=401, detail="invalid api key")
    return tenant

async def get_budget(tenant: Annotated[str, Depends(get_tenant)]) -> Budget:
    return await load_budget(tenant)

@app.post("/v1/chat")
async def chat(req: ChatRequest, budget: Annotated[Budget, Depends(get_budget)]):
    if budget.exhausted:
        raise HTTPException(status_code=429, detail="quota exceeded")
    return {"text": await call_model(req.prompt)}
```

`get_tenant` runs once per request even though two dependencies want it. A dependency that `yield`s gets teardown after the response is sent, which is the right shape for a database session or a span.

### 2.4 `lifespan` — load the model once

Loading model weights takes seconds and gigabytes. Doing it inside a handler does it per request; doing it at import time does it even during tests. The `lifespan` async context manager is the correct hook — the FastAPI docs make this exact ML-model case their motivating example.

```python
from contextlib import asynccontextmanager

models: dict[str, object] = {}

@asynccontextmanager
async def lifespan(app: FastAPI):
    models["embedder"] = load_embedder()      # startup: once per process
    yield
    models.clear()                             # shutdown: release it

app = FastAPI(lifespan=lifespan)
```

Note the shape: it is exactly F01 §4.2's `@asynccontextmanager`, everything before `yield` being setup and everything after being teardown. If you pass `lifespan`, the older `@app.on_event("startup")` handlers no longer run at all — it is one or the other, not both.

### 2.5 `BackgroundTasks` and its honest limit

`BackgroundTasks` runs work after the response is sent, in the same process:

```python
@app.post("/v1/chat")
async def chat(req: ChatRequest, background: BackgroundTasks):
    result = await call_model(req.prompt)
    background.add_task(write_audit_log, req.prompt, result)
    return {"text": result}
```

That is genuinely useful for logging and cache warming. It is **not** a task queue: the work dies with the process, there is no retry, no visibility, and no durability. If the task matters — a re-indexing job, a long agent run, anything a user will ask about later — it belongs in a real queue (F13 covers the options, `docs/08` covers the architecture).

---

## 3. Flask

### 3.1 Micro means micro

Flask gives you routing, request/response objects, Jinja templating, and a context system. No ORM, no validation layer, no admin. That is a feature when the service is small and a liability when it grows into a product, because you end up assembling Django from parts and doing it worse.

The pattern that keeps a Flask app testable is the **application factory** — build the app inside a function so tests can construct one with different config:

```python
from flask import Flask

def create_app(config: dict | None = None) -> Flask:
    app = Flask(__name__)
    app.config.update(config or {})
    from .routes import bp
    app.register_blueprint(bp)
    return app
```

### 3.2 The context system

Flask's `request`, `g`, and `current_app` are globals that are not really global — they are proxies to whichever context is active on the current thread. This is why `current_app` works inside a request and raises outside one, and why background threads you spawn yourself cannot see the request that started them.

`g` is per-request scratch space, not a cache. It is emptied at the end of every request, and using it to hold a model or a connection pool is a common and expensive mistake — module-level or an extension's `init_app` is where those belong.

### 3.3 Async in Flask buys less than you think

Flask supports `async def` views if installed as `flask[async]`. What it does is precise, and the docs are refreshingly blunt: Flask starts an event loop in a thread, runs the view there, and returns the result. Therefore:

> Each request still ties up one worker, even for async views. [...] the number of requests your application can handle at one time will remain the same.

So `async def` in Flask lets you `await` several things concurrently *inside one request* — three parallel tool calls, say — but it does not raise your concurrency ceiling, because Flask is still WSGI and still one worker per request. You also cannot spawn background tasks with `asyncio.create_task`: the loop stops when the view returns, cancelling anything still pending.

::: warning
If your codebase is mostly async, the docs point at Quart — a reimplementation of Flask on ASGI — rather than pushing Flask further. For a new AI service the honest answer is usually FastAPI. Choose Flask when it is already there, when the service is genuinely small, or when the team knows it deeply.
:::

### 3.4 Streaming from a WSGI app

Flask streams by returning a generator, which is F01 §4.1's mechanism in its natural habitat. The catch is that the request context is gone by the time the generator runs, so anything touching `request` needs `stream_with_context`:

```python
from flask import Response, stream_with_context

@app.post("/v1/chat/stream")
def chat_stream():
    prompt = request.json["prompt"]

    @stream_with_context
    def generate():
        for token in model.stream(prompt):
            yield f"data: {token}\n\n"

    return Response(generate(), mimetype="text/event-stream")
```

This works, but every streamed response holds a worker for its full duration — the WSGI cost from §1.2, paid at the worst possible time. `docs/06` owns the SSE wire format itself.

---

## 4. Django

### 4.1 When the batteries win

Django is the right call when the AI feature is one part of a product rather than the whole of it. If you need user accounts, permissions, an admin interface for non-engineers to inspect and correct data, migrations, multi-tenancy, and a billing model — Django ships all of that, and assembling it on FastAPI is months of work that adds no differentiation.

Django 6.0 (released 2025-12-03) supports Python 3.12 through 3.14. Note that **6.0 is a standard sixteen-month release, not an LTS** — Django 5.2 is the current LTS. If your organisation pins to LTS, that is the one to target.

### 4.2 The ORM, and its async interface

The ORM is Django's centre of gravity. Every `QuerySet` method that issues SQL has an `a`-prefixed async variant, and querysets support `async for`:

```python
async for author in Author.objects.filter(name__startswith="A"):
    book = await author.books.afirst()

conversation = await Conversation.objects.acreate(tenant_id=tenant, prompt=prompt)
await conversation.asave()
```

One gap to know: **transactions do not yet work in async mode**. Anything needing `atomic()` has to go through `sync_to_async()`.

### 4.3 Crossing the sync/async boundary

Django's async story is a real ASGI stack with a synchronous core, and `asgiref` provides the two adapters that bridge them. Calling sync ORM code directly from an async context raises `SynchronousOnlyOperation` — a guardrail, not a bug:

```python
from asgiref.sync import sync_to_async

async def summarize_view(request):
    # Wrong: raises SynchronousOnlyOperation
    # rows = list(Document.objects.filter(tenant=request.tenant))

    rows = await sync_to_async(
        lambda: list(Document.objects.filter(tenant=request.tenant)),
        thread_sensitive=True,
    )()
    return JsonResponse({"summary": await call_model(rows)})
```

`thread_sensitive=True` is the default and the safe choice: it runs the wrapped code in the same thread as other thread-sensitive work, which database adapters require. `thread_sensitive=False` spawns a fresh thread — faster, and wrong for anything touching the ORM.

::: danger
`DJANGO_ALLOW_ASYNC_UNSAFE` disables this protection. The Django docs warn it risks data loss or corruption. It exists for notebooks and debugging. Never set it in production.
:::

```mermaid
flowchart LR
    subgraph AsyncSide["Async context — the event loop"]
        A1["async def view"]
        A2["await Model.objects.acreate()"]
        A3["async for row in qs"]
    end
    subgraph Bridge["asgiref adapters"]
        B1["sync_to_async<br/>thread_sensitive=True"]
        B2["async_to_sync"]
    end
    subgraph SyncSide["Sync context — Django's core"]
        S1["Sync ORM / transactions"]
        S2["Legacy middleware"]
    end

    A1 --> A2
    A1 --> A3
    A1 -- "must wrap" --> B1 --> S1
    S2 -- "calling async code" --> B2 --> A1
    A1 -. "direct call raises<br/>SynchronousOnlyOperation" .-> S1

    classDef asyncNode fill:#d4f4dd,stroke:#2d7a4a,color:#0f2e1d
    classDef bridgeNode fill:#ede9fe,stroke:#7c3aed,color:#2a1a4d
    classDef syncNode fill:#dbeafe,stroke:#2563eb,color:#0f2444
    class A1,A2,A3 asyncNode
    class B1,B2 bridgeNode
    class S1,S2 syncNode
```

### 4.4 Django 6.0 Background Tasks

Django 6.0 added a built-in Background Tasks framework — a standard way to declare deferrable work:

```python
from django.tasks import task

@task
def reindex_corpus(tenant_id: int) -> None:
    ...

reindex_corpus.enqueue(tenant_id=42)
```

The important caveat, stated plainly in the release notes: **Django handles the queuing, external workers handle the execution.** It standardises the interface so libraries stop inventing their own; it does not replace Celery or a hosted queue. That distinction matters when you are choosing an architecture in `docs/08`.

---

## 5. Streamlit

### 5.1 The rerun model is the whole framework

Streamlit is not a request/response framework and reasoning about it as one guarantees confusion. Its execution model is one sentence: **Streamlit runs your script from top to bottom at every user interaction or code change.** Every widget interaction re-executes the entire file, in a blank slate with no variables carried over.

```mermaid
flowchart TD
    A["User moves a slider"] --> B["ENTIRE script re-executes<br/>top to bottom"]
    B --> C{"Is this line<br/>protected?"}
    C -- "no" --> D["Model reloaded.<br/>Query re-run.<br/>Counter reset to 0.<br/>Seconds of latency, every keystroke."]
    C -- "@st.cache_resource" --> E["Model returned from cache<br/>same instance, no copy"]
    C -- "@st.cache_data" --> F["DataFrame returned from cache<br/>fresh copy, mutation-safe"]
    C -- "st.session_state" --> G["Value survives the rerun"]

    classDef trigger fill:#dbeafe,stroke:#2563eb,color:#0f2444
    classDef question fill:#fef3c7,stroke:#d97706,color:#3d2a05
    classDef bad fill:#fde2e2,stroke:#c0392b,color:#3d1210
    classDef good fill:#d4f4dd,stroke:#2d7a4a,color:#0f2e1d
    class A,B trigger
    class C question
    class D bad
    class E,F,G good
```

Everything else in Streamlit is a way of surviving that rerun.

### 5.2 `session_state` for values that must persist

Because each rerun starts blank, an ordinary variable cannot accumulate. `st.session_state` is the per-session dictionary that survives:

```python
import streamlit as st

if "messages" not in st.session_state:
    st.session_state.messages = []

prompt = st.chat_input("Ask something")
if prompt:
    st.session_state.messages.append({"role": "user", "content": prompt})
```

Both `st.session_state.key` and `st.session_state["key"]` work. The guard-then-initialise idiom above is the standard shape, because the initialiser must not run on every rerun.

### 5.3 `cache_data` versus `cache_resource` — the distinction that saves you

This is the one people get wrong, and getting it wrong is what makes Streamlit apps feel slow.

- **`@st.cache_data`** — for serialisable *data*: DataFrames, arrays, API results. Returns a **fresh copy** each call, so mutating the result cannot corrupt the cache.
- **`@st.cache_resource`** — for unserialisable *global resources*: ML models, database connections. Returns **the same instance**, no copying. The docs call it "the recommended way to cache global resources like ML models or database connections."

```python
@st.cache_resource
def get_embedder():
    return SentenceTransformer("all-MiniLM-L6-v2")   # loaded once per server

@st.cache_data(ttl=600)
def search(query: str) -> pd.DataFrame:
    return run_vector_search(query)                   # cached per argument, copied out
```

Use `cache_data` for a model and you serialise multi-gigabyte weights on every call. Use `cache_resource` for a DataFrame and a mutation in one session silently corrupts every other session. Because `cache_resource` hands out one shared instance, the object must be thread-safe.

### 5.4 Streaming tokens

`st.write_stream` renders a generator or stream with a typewriter effect and returns the full response — a string when the stream was all text. It natively understands OpenAI and LangChain streams, and accepts any generator, so wrapping another SDK is a few lines:

```python
with st.chat_message("assistant"):
    full = st.write_stream(token_generator(prompt))
st.session_state.messages.append({"role": "assistant", "content": full})
```

Capturing the return value is what lets you append the finished message to history — the stream itself is consumed by the render.

### 5.5 What Streamlit is not

Streamlit is the fastest way to put a model in front of a stakeholder, and it is not a production service. Be direct about this when someone asks to "just ship the Streamlit app":

- There is no route-level API. It cannot serve another service.
- Auth is not built in.
- The rerun model makes per-request cost hard to reason about and harder to bound.
- Horizontal scaling is awkward: `cache_resource` is per server process, so every replica loads its own copy of the model and sessions are sticky.

The healthy pattern is Streamlit calling a FastAPI service over HTTP. The demo stays a demo, the API is the product, and both keep their strengths.

---

## 6. Serving it in production

### 6.1 Workers multiply memory

You can run multiple worker processes with `--workers`:

```bash
fastapi run --workers 4 main.py
uvicorn main:app --host 0.0.0.0 --port 8080 --workers 4
```

Each worker is a **separate process** with its own Python heap. For an ordinary CRUD service that is cheap. For a service that loads model weights in `lifespan`, it is not: four workers holding a 3 GB model is 12 GB, not 3 GB. This is the arithmetic that catches teams out, and it is why the CPU-core heuristic for worker counts is wrong here — **size workers by memory, then check you have the cores.**

Three ways out, in order of preference:

1. **Don't hold weights locally.** If inference is a provider API call, your service is I/O-bound and one async worker handles enormous concurrency. Most agent services are in this category.
2. **Separate the model.** Put inference behind its own service or a dedicated runtime, and let the API layer scale independently.
3. **Preload and fork.** `gunicorn --preload` loads the app once and forks, so copy-on-write shares the pages — until Python's garbage collector touches the objects' headers and un-shares them. Call `gc.freeze()` in the parent before forking to prevent exactly that (F11 §4.2).

### 6.2 Workers or replicas?

The FastAPI deployment docs are explicit: on Kubernetes you will probably **not** want workers, and should run a single uvicorn process per container instead. Let the orchestrator do the process management it already does well, and keep one knob rather than two. `F07` owns containers and readiness; `docs/08` owns the surrounding architecture.

---

## 7. Choosing

```mermaid
flowchart TD
    A["What are you building?"] --> B{"Is the deliverable<br/>a clickable demo?"}
    B -- yes --> C["Streamlit<br/>calling your API"]
    B -- no --> D{"Does it need users, admin,<br/>permissions, migrations?"}
    D -- yes --> E["Django<br/>target 5.2 LTS if you pin"]
    D -- no --> F{"Mostly an API in front<br/>of model calls?"}
    F -- yes --> G["FastAPI<br/>the default for AI services"]
    F -- no --> H{"Small, or already<br/>a Flask codebase?"}
    H -- yes --> I["Flask<br/>accept the WSGI ceiling"]
    H -- no --> G

    classDef question fill:#fef3c7,stroke:#d97706,color:#3d2a05
    classDef primary fill:#d4f4dd,stroke:#2d7a4a,color:#0f2e1d
    classDef secondary fill:#dbeafe,stroke:#2563eb,color:#0f2444
    classDef demo fill:#ede9fe,stroke:#7c3aed,color:#2a1a4d
    class A secondary
    class B,D,F,H question
    class G primary
    class E secondary
    class I secondary
    class C demo
```

| | FastAPI | Django | Flask | Streamlit |
|---|---|---|---|---|
| Interface | ASGI | WSGI + ASGI | WSGI | WSGI (rerun model) |
| Long model calls | Native | ASGI mode | Ties up a worker | Blocks the rerun |
| Validation | Pydantic, built in | Forms / DRF | Bring your own | N/A |
| ORM | Bring your own | Built in, async variants | Bring your own | N/A |
| Admin UI | No | Yes | No | It *is* the UI |
| Streaming | Native SSE/WebSocket | ASGI mode | `stream_with_context` | `st.write_stream` |
| Best for | The AI API | The AI product | Small or existing | The demo |

---

## Where this shows up in the handbook

- `docs/02-agentic-frameworks.md` — the framework examples run inside a service; the `def`-vs-`async def` rule in §2.2 governs whether their tool calls actually run concurrently.
- `docs/06-api-design-for-ai-services.md` — that chapter's FastAPI SSE endpoint is §2 of this doc in practice. It owns the wire contract; this doc owns the framework mechanism underneath it.
- `docs/07-software-engineering-practices-for-ai.md` — the worker-sizing arithmetic in §6.1 is what turns that chapter's resiliency advice into a concrete deployment.
- `docs/08-system-and-data-architecture-patterns.md` — §2.5 and §4.4 mark the boundary where in-process background work has to become a real queue.
- `docs/foundations/F01-python-for-ai-engineering.md` — `lifespan` (§2.4) is F01's `@asynccontextmanager`; Flask streaming (§3.4) is its generator section.
- `docs/foundations/F07-containers-and-deployment.md` — §6.2's "one process per container" is the deployment shape that doc assumes.

## Sources & further reading

- [PEP 3333 — Python Web Server Gateway Interface v1.0.1](https://peps.python.org/pep-3333/) — the WSGI specification and its `(environ, start_response)` callable, referenced in §1.1.
- [ASGI Specification — main](https://asgi.readthedocs.io/en/latest/specs/main.html) — the official ASGI spec, the `(scope, receive, send)` signature, and its stated relationship to WSGI, referenced in §1.
- [Concurrency and async / await — FastAPI](https://fastapi.tiangolo.com/async/) — official source for `def` path operations running in an external threadpool, referenced in §2.2.
- [Lifespan Events — FastAPI](https://fastapi.tiangolo.com/advanced/events/) — the `asynccontextmanager` lifespan pattern and the ML-model loading example, referenced in §2.4.
- [Server Workers — Uvicorn with Workers — FastAPI](https://fastapi.tiangolo.com/deployment/server-workers/) — the `--workers` option and the recommendation to prefer one process per container on Kubernetes, referenced in §6.
- [Using `async` and `await` — Flask](https://flask.palletsprojects.com/en/stable/async-await/) — official source for Flask running async views in a per-request event loop, the unchanged concurrency ceiling, and the Quart recommendation, referenced in §3.3.
- [Asynchronous support — Django](https://docs.djangoproject.com/en/6.0/topics/async/) — `sync_to_async`, `async_to_sync`, `thread_sensitive`, the async ORM, and `SynchronousOnlyOperation`, referenced in §4.2 and §4.3.
- [Django 6.0 release notes](https://docs.djangoproject.com/en/6.0/releases/6.0/) — Background Tasks, Template Partials, CSP, and the supported Python versions, referenced in §4.1 and §4.4.
- [Caching overview — Streamlit](https://docs.streamlit.io/develop/concepts/architecture/caching) — the top-to-bottom rerun model and the `cache_data` vs `cache_resource` distinction, referenced in §5.1 and §5.3.
- [Session State — Streamlit](https://docs.streamlit.io/develop/concepts/architecture/session-state) — how state survives reruns and the dictionary/attribute API, referenced in §5.2.

## Hands-on project idea

Build the same tiny "summarize this text" endpoint four times and measure the difference, because reading about §1.2 is much less convincing than watching it. Give each version one endpoint that calls a deliberately slow fake model — `await asyncio.sleep(3)` for async, `time.sleep(3)` for sync — and then hit each with fifty concurrent requests using `hey`, `wrk`, or a twenty-line `httpx.AsyncClient` script.

Build it as: (1) FastAPI with `async def` and an awaited sleep; (2) FastAPI with `async def` and a *blocking* sleep, to see §2.2's trap in the numbers; (3) FastAPI with plain `def` and a blocking sleep, to see the threadpool rescue it; (4) Flask with a blocking sleep on a single worker. Record total wall-clock time for all fifty. You should see roughly three seconds, one hundred and fifty seconds, something in between bounded by the threadpool, and one hundred and fifty seconds again.

Then add a `lifespan` handler that "loads a model" by allocating a large object and logging its id, run with `--workers 4`, and confirm from the logs that it loaded four times with four different ids — that is §6.1's memory multiplication, made visible. Finally, wrap the whole thing in a Streamlit page that calls version 1 over HTTP, cache the client with `@st.cache_resource`, and deliberately swap it to `@st.cache_data` once to watch it break.
