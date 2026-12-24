---
description: "The Python packages behind production AI services: httpx, tenacity, pydantic-settings, Polars, DuckDB, SQLAlchemy 2.0, ruff, structlog and how to audit them."
---

# The Python Package Toolbelt

## Overview

There is a set of maybe twenty packages that show up in nearly every serious Python AI service, and almost none of them are AI packages. They are the unglamorous layer that decides whether your service survives contact with production: the HTTP client that pools connections properly, the retry decorator that backs off instead of hammering a rate-limited provider, the settings object that fails at startup rather than at 3 a.m. when a variable was misspelled, the vector-store client whose batch size determines whether an ingest job finishes. This doc is a working tour of that layer, with the usage that matters and the failure mode each package exists to prevent. It deliberately excludes what the handbook already owns elsewhere: `docs/03` owns NumPy, Pandas, PyTorch, and scikit-learn; `docs/02` owns LangChain, LangGraph, CrewAI, and ADK; `F01` owns Pydantic itself and `uv`.

::: warning Perishable by design
This is the least stable doc in the foundations tier and it is labelled that way on purpose. The rest of the tier describes mechanisms — HNSW, the ASGI spec, the CPython object model — that will read correctly in five years. This one names products, and products churn. Everything here was verified live on **2026-08-02**; treat version-specific details as needing a re-check, and treat section 1 as the part with a long shelf life, because knowing *how to evaluate* a dependency outlasts any list of them.
:::

## Prerequisites

Only if these are unfamiliar:

- [F01 — Python for AI Engineering](./F01-python-for-ai-engineering.md) — Pydantic, `uv`, and `asyncio`, which most of this doc builds on.
- [F04 — Embeddings & Vector Indexes](./F04-embeddings-and-vector-indexes.md) — for section 6. F04 explains what an index *is*; this doc only covers the client calls.

## What you'll be able to do after this doc

- Audit a candidate dependency in about five minutes and justify the decision.
- Build an HTTP layer that pools connections, times out correctly, and retries only what should be retried.
- Load configuration so a missing or malformed variable fails loudly at startup.
- Pick between Polars, DuckDB, and Pandas for a data step, and know when the answer is Spark instead.
- Write the client-side calls for a vector store — create, upsert, filtered query, batch — and know which knob decides whether a bulk ingest completes.
- Choose a background-work tool that matches the durability you actually need.
- Assemble a `pyproject.toml` for an agent service without cargo-culting one.

---

## 1. Auditing a dependency

Every package is a permanent liability: code you did not write, running in your process, with your credentials. The five-minute check that prevents most regret:

| Check | What you are looking for | Red flag |
|---|---|---|
| Maintenance | Commits and releases in the last six months; issues answered | Last release two years ago, issues unanswered |
| Bus factor | More than one maintainer, or corporate backing | One person, no organisation |
| Transitive weight | `uv tree` — what comes with it? | A "small utility" pulling in twelve packages |
| Typing | Ships `py.typed`, has real annotations | No types, so your type checker goes blind at the boundary |
| Async support | Native `async` if you need it | Sync-only, forcing `to_thread` everywhere (F01 §3.4) |
| Scope fit | Does it do one thing? | A framework where you needed a function |
| Licence | Compatible with your use | AGPL in a proprietary service |

Two habits worth keeping. **Prefer the standard library when it is close enough** — `pathlib`, `dataclasses`, `functools`, `itertools`, `contextlib`, `collections`, and `concurrent.futures` cover an enormous amount of what people install packages for. And **pin your lockfile, float your manifest**: `pyproject.toml` expresses intent with loose bounds, `uv.lock` pins the exact resolved graph, and the lockfile is what gets committed and deployed.

---

## 2. HTTP and resilience

### 2.1 `httpx`

`httpx` is the async-capable HTTP client. The critical usage detail is connection pooling, and the docs are direct about the way people get it wrong: to benefit from pooling, do **not** instantiate a client per call — for example by using `async with` inside a hot loop. Keep one client for the application's lifetime, or one scoped client passed through.

```python
import httpx

# Created once — at module scope, or better, in a FastAPI lifespan (F09 §2.4).
client = httpx.AsyncClient(
    timeout=httpx.Timeout(60.0, connect=5.0),
    limits=httpx.Limits(max_connections=100, max_keepalive_connections=20),
)

async def call_provider(payload: dict) -> dict:
    response = await client.post("https://api.example.com/v1/messages", json=payload)
    response.raise_for_status()
    return response.json()
```

Two things to set deliberately. **Timeouts**: the connect timeout should be short (a few seconds) and the read timeout long, because a model generating a long response legitimately takes minutes — one global 30-second timeout will cut off real work while still waiting too long on a dead host. **Limits**: `max_connections` is the real concurrency ceiling on your outbound calls, and it interacts with the semaphore from F01 §3.3.

Streaming uses a dedicated context block:

```python
async with client.stream("POST", url, json=payload) as response:
    async for line in response.aiter_lines():
        yield line
```

If you stream *without* the context block, you must call `Response.aclose()` yourself or you leak the connection.

### 2.2 `tenacity`

Retries are where naive code makes an outage worse. `tenacity` is the general-purpose retry library, and it supports asyncio natively — including doing the sleeps asynchronously, which matters because a synchronous `time.sleep` in a retry loop would block the whole event loop (F11 §3.1).

```python
from tenacity import (
    retry, stop_after_attempt, wait_exponential, retry_if_exception_type,
)

@retry(
    retry=retry_if_exception_type((httpx.TimeoutException, RateLimitError)),
    wait=wait_exponential(multiplier=1, min=2, max=60),
    stop=stop_after_attempt(5),
    reraise=True,
)
async def call_model(prompt: str) -> str:
    ...
```

The three primitives that matter: `stop_after_attempt` bounds the attempts, `wait_exponential` computes `2^x * multiplier` between bounds, and `retry_if_exception_type` restricts retries to the errors that are actually transient.

::: danger
Retrying the wrong thing is worse than not retrying. A 429 or a timeout is transient and should back off. A 400 or a 401 is deterministic — retrying it five times just multiplies a guaranteed failure. And never retry a non-idempotent write without an idempotency key; `docs/06` owns that contract.
:::

---

## 3. Configuration

`pydantic-settings` makes configuration a validated Pydantic model rather than a scatter of `os.environ.get` calls. Its value is the failure timing: a missing or malformed variable raises at construction, at startup, with the field name in the message — instead of surfacing as a `None` three layers deep during a request.

```python
from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="APP_", env_file=".env")

    anthropic_api_key: str                                   # required — no default
    model_id: str = "claude-opus-5"
    max_concurrency: int = Field(default=5, ge=1, le=50)
    database_url: str

settings = Settings()
```

`APP_ANTHROPIC_API_KEY` populates the first field. The precedence order runs CLI arguments, then init kwargs, then environment variables, then the dotenv file, then a secrets directory, then defaults — so a real environment variable always beats a stale `.env` on a developer's machine. `F06` owns where secrets should actually come from in production; this is the loading mechanism, not the storage decision.

---

## 4. Data work that isn't Spark

### 4.1 `polars`

Polars is a DataFrame library in Rust with a lazy API. Build a query with `scan_*`, and nothing runs until `collect()` — at which point an optimizer applies **predicate pushdown** (filter as early as possible, ideally during the file read) and **projection pushdown** (read only the columns you need).

```python
import polars as pl

result = (
    pl.scan_parquet("s3://corpus/documents/*.parquet")
    .filter(pl.col("lang") == "en")
    .select(["doc_id", "text", "source"])
    .group_by("source")
    .agg(pl.len().alias("n"))
    .collect()
)
```

If that shape looks like F10's Spark code, it should — same lazy-plan-then-optimise idea, one machine instead of a cluster.

### 4.2 `duckdb`

DuckDB is an embedded analytical database that queries files and in-memory frames directly with SQL, no server and no load step:

```python
import duckdb

duckdb.sql("SELECT * FROM 's3://corpus/documents/*.parquet' WHERE lang = 'en'")
duckdb.sql("SELECT source, count(*) FROM my_pandas_df GROUP BY source")
```

It reads Pandas DataFrames, Polars DataFrames, and PyArrow tables by name in the SQL — though those references are read-only, so `INSERT`/`UPDATE` against them is not possible. Results convert back with `.df()`, `.pl()`, `.arrow()`, or `.fetchnumpy()`.

The practical rule: **DuckDB when the operation is naturally SQL** (joins, aggregations, window functions over Parquet), **Polars when it is naturally a DataFrame pipeline**, **Pandas when the data is small and the ecosystem integration matters**, **Spark only when it genuinely does not fit on one machine** (F10 §1).

---

## 5. Persistence

### 5.1 SQLAlchemy 2.0

The 2.0 declarative style is fully typed, which means your ORM models participate in type checking instead of being an opaque blob:

```python
from sqlalchemy import String, select, create_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, Session

class Base(DeclarativeBase): ...

class Conversation(Base):
    __tablename__ = "conversation"
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), index=True)
    prompt: Mapped[str]

engine = create_engine("postgresql+psycopg://localhost/app")

with Session(engine) as session:
    stmt = select(Conversation).where(Conversation.tenant_id == "acme")
    for row in session.scalars(stmt):
        print(row.prompt)
```

`Mapped[int]` gives both the Python type and the SQL column type from one annotation. The legacy `session.query(...)` API still works but `select()` is the 2.0 style and the one to write in new code. For async, use `create_async_engine` and `AsyncSession`.

`alembic` (same maintainers) handles migrations, and `redis` is the standard client for caching and rate-limit counters.

---

## 6. Vector-store clients

This section covers **only the client surface** — the Python calls you write and how they fail. [`docs/11`](../11-vector-databases.md) owns the vector store as a system: choosing one, designing the collection, hybrid retrieval, multi-tenancy, and production operation. `F04` owns how HNSW and IVF actually work; `docs/08` owns build-versus-buy; `docs/05` owns retrieval strategy. What follows assumes those decisions are made.

```mermaid
flowchart TD
    A["Where do the vectors live?"] --> B{"Already running<br/>Postgres?"}
    B -- yes --> C["pgvector<br/>One database, real joins,<br/>transactional with your data"]
    B -- no --> D{"Need a dedicated<br/>vector service?"}
    D -- yes --> E["qdrant-client / chromadb<br/>Rich payload filtering,<br/>separate service to operate"]
    D -- no --> F["faiss<br/>In-process, no server,<br/>you own persistence"]

    classDef question fill:#fef3c7,stroke:#d97706,color:#3d2a05
    classDef pg fill:#dbeafe,stroke:#2563eb,color:#0f2444
    classDef svc fill:#ede9fe,stroke:#7c3aed,color:#2a1a4d
    classDef lib fill:#d4f4dd,stroke:#2d7a4a,color:#0f2e1d
    class A pg
    class B,D question
    class C pg
    class E svc
    class F lib
```

### 6.1 `pgvector` — vectors in the database you already run

pgvector is a Postgres extension that stores vectors alongside the rest of your data, supporting exact and approximate nearest-neighbour search. It offers HNSW (better query performance, slower to build) and IVFFlat (faster to build, somewhat lower query performance), and six distance operators — `<->` L2, `<=>` cosine, `<#>` negative inner product, `<+>` L1, plus `<~>` Hamming and `<%>` Jaccard for binary vectors.

```sql
CREATE TABLE items (id bigserial PRIMARY KEY, embedding vector(3));
INSERT INTO items (embedding) VALUES ('[1,2,3]'), ('[4,5,6]');
SELECT * FROM items ORDER BY embedding <-> '[3,1,2]' LIMIT 5;
```

From Python you drive it through any Postgres driver — `psycopg` being the usual choice:

```python
import psycopg
from pgvector.psycopg import register_vector

conn = psycopg.connect("postgresql://localhost/app")
register_vector(conn)

conn.execute(
    "INSERT INTO items (doc_id, embedding) VALUES (%s, %s)", (doc_id, embedding)
)
rows = conn.execute(
    "SELECT doc_id FROM items WHERE tenant = %s ORDER BY embedding <=> %s LIMIT 5",
    (tenant, query_embedding),
).fetchall()
```

The reason to reach for this first: metadata filtering is just a `WHERE` clause, joins to your real tables work, and the vectors are inside the same transaction and the same backup as everything else. That removes an entire class of consistency bug that separate vector services introduce.

### 6.2 `qdrant-client` — a dedicated service

```python
from qdrant_client import QdrantClient
from qdrant_client.models import (
    VectorParams, Distance, PointStruct, Filter, FieldCondition, MatchValue,
)

client = QdrantClient(url="http://localhost:6333")

client.create_collection(
    collection_name="documents",
    vectors_config=VectorParams(size=384, distance=Distance.COSINE),
)

client.upsert(
    collection_name="documents",
    points=[
        PointStruct(id=1, vector=embedding, payload={"tenant": "acme", "lang": "en"}),
    ],
)

hits = client.query_points(
    collection_name="documents",
    query=query_embedding,
    query_filter=Filter(
        must=[FieldCondition(key="tenant", match=MatchValue(value="acme"))]
    ),
    limit=5,
)
```

The four calls are the whole client surface: `create_collection`, `upsert`, `query_points`, and a delete. `chromadb` covers the same ground with a lighter footprint and an embedded mode; `faiss` is the in-process library with no server at all, which means you own persistence, updates, and deletion yourself.

### 6.3 The three things that actually go wrong

Regardless of which store you pick, the client-side failures are the same:

1. **Batch size.** Upserting one point per call over a network is the difference between an ingest job taking twenty minutes and taking two days. Batch to hundreds or low thousands of points per request, and if the store rejects the payload as too large, halve it rather than dropping to one.
2. **Dimension mismatch.** The collection is created with a fixed vector size. Changing embedding models changes that size, and there is no migration — you re-embed and rebuild. Decide the model before you build the index (F04).
3. **Filter-then-search versus search-then-filter.** A restrictive metadata filter applied *after* an approximate search can return far fewer results than `limit`, or none. Every store handles this differently and it is the most common "why is recall terrible?" bug. F04 §on pre- vs post-filtering owns the mechanism.

---

## 7. Background work

| Tool | Durability | Reach for it when |
|---|---|---|
| `BackgroundTasks` (FastAPI) | None — dies with the process | Logging, cache warming, fire-and-forget (F09 §2.5) |
| `asyncio.create_task` | None, and easy to lose | Never for work that matters; keep a reference or it can be garbage-collected mid-flight |
| `arq` / RQ | Redis-backed, durable | Async-native services already running Redis; simplest real queue |
| Celery | Durable, mature, heavy | Complex workflows, scheduling, retries, an existing Celery org |
| Django Tasks | Interface only | Django 6.0 apps — it standardises enqueueing; workers are still external (F09 §4.4) |
| APScheduler | In-process scheduling | Cron-like jobs where a missed run is acceptable |

The decision is really one question: **if the process dies mid-task, does the work need to survive?** If yes, you need a broker, and everything in the top two rows is disqualified regardless of how convenient it looks.

---

## 8. CLI and terminal output

`typer` builds a CLI from type hints, the same trick FastAPI plays for HTTP — its own docs call it "the FastAPI of CLIs":

```python
import typer

app = typer.Typer()

@app.command()
def ingest(source: str, batch_size: int = 256, dry_run: bool = False) -> None:
    """Ingest a corpus into the vector store."""
    ...

if __name__ == "__main__":
    app()
```

That gives `--batch-size`, a `--dry-run/--no-dry-run` flag, `--help`, validation, and shell completion with no extra code. `click` is what Typer is built on and remains the right choice when you need fine control; `rich` handles tables, progress bars, and syntax highlighting, and is worth adding purely for readable progress on long ingest jobs.

---

## 9. Serialization and speed

`orjson` is a fast JSON library that serialises `datetime`, `UUID`, and NumPy types natively — relevant because agent traces are large and JSON-heavy, and the default `json` module becomes a measurable cost at volume. `msgspec` goes further, combining very fast serialization with schema validation, and is worth evaluating when Pydantic validation itself shows up in a profile. Neither is a default; add them when measurement says to (F11 §8).

---

## 10. Quality tooling

`ruff` is the one non-negotiable. It is a linter *and* formatter written in Rust, replacing Flake8 and its plugin ecosystem, Black, isort, pydocstyle, pyupgrade, and autoflake, at 10–100× the speed. One tool, one config block, and fast enough to run on every save.

```toml
[tool.ruff]
line-length = 100
target-version = "py312"

[tool.ruff.lint]
select = ["E", "F", "I", "UP", "B", "SIM", "ASYNC"]
```

`ASYNC` is worth calling out — it catches blocking calls inside async functions, which is F01 §3.4's bug found statically instead of in production.

Alongside it: `mypy` for type checking, `pytest` with `pytest-asyncio` for async tests and `pytest-cov` for coverage, `hypothesis` for property-based testing (excellent for parsers and chunkers, where you care that *no* input crashes), and `pre-commit` to run the lot before anything lands.

---

## 11. Observability

`structlog` makes log entries dictionaries rather than strings, which is what makes them queryable. Its two ideas are **binding** context onto a logger so it rides along on every subsequent call, and **processors** — functions that take and return dictionaries — that transform entries on the way out, ending in a JSON renderer in production.

```python
import structlog

log = structlog.get_logger()
request_log = log.bind(request_id=request_id, tenant=tenant)

request_log.info("tool_call_started", tool="search_docs", args_size=len(args))
request_log.info("tool_call_finished", tool="search_docs", duration_ms=42)
```

Both lines carry `request_id` and `tenant` without repeating them. Pair it with the `opentelemetry-api` / `opentelemetry-sdk` packages for tracing — `F08` owns the span conventions and what to record.

---

## 12. Putting it together

An honest starting `pyproject.toml` for an agent service — every entry earning its place from the sections above:

```toml
[project]
name = "agent-service"
version = "0.1.0"
requires-python = ">=3.12"
dependencies = [
    "fastapi",              # the API layer            (F09)
    "uvicorn[standard]",    # the ASGI server          (F09 §6)
    "pydantic>=2",          # validation and schemas   (F01)
    "pydantic-settings",    # config that fails loudly (§3)
    "httpx",                # pooled async HTTP        (§2.1)
    "tenacity",             # bounded retries          (§2.2)
    "sqlalchemy>=2",        # typed ORM                (§5)
    "alembic",              # migrations               (§5)
    "structlog",            # structured logs          (§11)
    "opentelemetry-sdk",    # traces                   (F08)
]

[project.optional-dependencies]
data = ["polars", "duckdb", "pyarrow"]
vector = ["pgvector", "psycopg[binary]"]
dev = [
    "ruff",
    "mypy",
    "pytest",
    "pytest-asyncio",
    "pytest-cov",
    "hypothesis",
    "pre-commit",
]
```

```bash
uv sync --extra dev
uv run ruff check --fix .
uv run pytest
```

Notice what is *not* there: no agent framework, no vector-store SDK beyond Postgres, no ML libraries. Those are real decisions with real trade-offs owned by `docs/02`, `docs/08`, and `docs/03` respectively — and a service that starts without them and adds one deliberately is in much better shape than one that installs four on day one.

---

## Where this shows up in the handbook

- `docs/02-agentic-frameworks.md` — the frameworks there sit on top of this layer; `httpx` and `tenacity` are what their retry and transport behaviour is built from.
- `docs/05-llm-application-development.md` — §6's client calls are the write and read path underneath that chapter's RAG pipeline.
- `docs/06-api-design-for-ai-services.md` — §2.2's retry rules are the client half of that chapter's idempotency contract.
- `docs/07-software-engineering-practices-for-ai.md` — §10's tooling is the concrete form of that chapter's quality gates.
- `docs/08-system-and-data-architecture-patterns.md` — §7's durability question is the one that chapter answers architecturally.
- `docs/foundations/F09-python-web-frameworks.md` — the `httpx` client in §2.1 belongs in F09's `lifespan`, not at module scope, in a real service.

## Sources & further reading

Verified live on 2026-08-02. This doc carries more sources than the foundations norm because it covers many packages; each link below backs a specific claim in the section noted.

- [Async Support — HTTPX](https://www.python-httpx.org/async/) — `AsyncClient`, the warning against instantiating clients in a hot loop, and streaming with `aiter_lines` / `aclose`, referenced in §2.1.
- [Tenacity documentation](https://tenacity.readthedocs.io/en/latest/) — `stop_after_attempt`, `wait_exponential`, `retry_if_exception_type`, and asyncio support with async sleeps, referenced in §2.2.
- [Settings Management — Pydantic](https://pydantic.dev/docs/validation/latest/concepts/pydantic_settings/) — `BaseSettings`, `SettingsConfigDict`, `env_prefix`, `env_file`, and the source precedence order, referenced in §3.
- [Lazy API — Polars user guide](https://docs.pola.rs/user-guide/concepts/lazy-api/) — lazy vs eager, `collect()`, and predicate/projection pushdown, referenced in §4.1.
- [Python client overview — DuckDB](https://duckdb.org/docs/current/clients/python/overview.html) — querying files and DataFrames directly with SQL, the read-only caveat, and result conversion, referenced in §4.2.
- [ORM Quick Start — SQLAlchemy 2.0](https://docs.sqlalchemy.org/en/20/orm/quickstart.html) — `DeclarativeBase`, `Mapped`, `mapped_column`, `Session`, and `select()`, referenced in §5.
- [pgvector](https://github.com/pgvector/pgvector) — the Postgres extension, HNSW vs IVFFlat, the distance operators, and the SQL shown in §6.1.
- [Quickstart — Qdrant](https://qdrant.tech/documentation/quickstart/) — `create_collection`, `upsert`, `query_points`, and payload filtering with `Filter`/`FieldCondition`, referenced in §6.2.
- [Typer](https://typer.tiangolo.com/) — building a CLI from type hints, referenced in §8.
- [Ruff](https://docs.astral.sh/ruff/) — the linter-and-formatter scope, the tools it replaces, and the 10–100× speed claim, referenced in §10.
- [structlog](https://www.structlog.org/en/stable/) — bound loggers, context binding, and processors, referenced in §11.

## Hands-on project idea

Build one small ingest service that uses this doc end to end, then break it deliberately. The service should take a directory of documents, embed them, and write them to Postgres with pgvector — configured by a `pydantic-settings` model, fetching embeddings over a single pooled `httpx.AsyncClient`, wrapped in `tenacity` retries, logging with `structlog`, and driven by a `typer` CLI with `--batch-size` and `--dry-run`.

Now make each safeguard prove itself. Move the `AsyncClient` construction inside the per-document loop and measure the throughput collapse — that is §2.1's warning in numbers. Point `retry_if_exception_type` at a 400-class error and watch five guaranteed failures instead of one. Delete a required environment variable and confirm it fails at startup with the field name, not mid-request. Set `--batch-size 1` against a few thousand documents, then 500, and record both times — that is §6.3's first failure mode, and the ratio will be larger than you expect.

Finally, query with a metadata filter restrictive enough that the approximate search returns fewer rows than your `LIMIT`, and confirm you can explain why. If you can articulate that one, you understand the difference between §6's client surface and F04's index mechanism — which is the boundary this whole doc is drawn around.
