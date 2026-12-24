---
description: "Vector databases in production: when you need one, collection design, hybrid retrieval and reranking, filtering, real-time ingest, scaling and operations."
---

# Vector Databases

## Overview

A vector database is the part of an AI system that answers "what do I already know that is relevant to this?" — and it is the component most likely to be the reason a RAG system quietly returns bad answers. The failure is rarely the model. It is a filter applied after the search that left three results instead of twenty, a tenant's documents visible to another tenant because isolation was a `WHERE` clause someone forgot, an index that has been stale for six hours, or a pure-dense search that cannot find a document because the user searched for an exact error code. This chapter is about the vector store as a *system*: when you need one at all, how to design it, how to make retrieval actually good, how to run it in real time, and what changes when the requirements come with an enterprise security review attached. [F04](./foundations/F04-embeddings-and-vector-indexes.md) already owns the index internals — HNSW, IVF, product quantization, the recall/latency/memory trade — and this chapter does not re-derive them. It starts one level up, where those mechanisms become an operational decision.

## Prerequisites

These chapters stand on their own. Read the matching foundations doc only if the
topic below is unfamiliar — they are reference, not a gate.

- [Embeddings & Vector Indexes](./foundations/F04-embeddings-and-vector-indexes.md) — for what an embedding encodes and how HNSW, IVF, and PQ actually work. This chapter assumes those mechanisms and builds on them.
- [The Python Package Toolbelt](./foundations/F13-python-package-toolbelt.md) — for the client-library calls (§6 there) that the patterns here are written in.
- [Document Ingestion & Index Freshness](./foundations/F05-document-ingestion-and-index-freshness.md) — for chunking and the write path feeding everything below.

## What you'll be able to do after this chapter

- Decide honestly whether a project needs a dedicated vector database, or whether Postgres — or plain keyword search — is the correct answer.
- Design a collection whose metadata makes filtering fast instead of making it a full scan.
- Build a retrieval pipeline that beats naive dense search: hybrid retrieval, fusion, and a reranking second stage.
- Diagnose and fix over-filtering, the single most common cause of "the right document exists but never comes back."
- Set a latency budget for an interactive endpoint and know which stage to cut when you miss it.
- Do the memory arithmetic before provisioning, and use quantization deliberately rather than as a panic response to a bill.
- Choose a tenant-isolation model you can defend in a security review, and enforce it in more than one layer.
- Answer the right-to-erasure question about embeddings, which is harder than it first appears.
- Re-index and migrate a live store with no downtime and no window where results are wrong.

---

## 1. When a vector database is the right answer

### 1.1 Start by not needing one

The most common architecture mistake in AI systems is provisioning a dedicated vector database on day one. It adds a service to operate, a second consistency domain, a backup story, and a place for your data to drift out of sync with the system of record — before anyone has confirmed the retrieval quality even matters yet.

The default that is right far more often than it is chosen: **put the vectors in the database you already run.** For most teams that is Postgres with pgvector. You get vectors in the same transaction, the same backup, and the same access-control model as the rest of your data, and metadata filtering is an ordinary `WHERE` clause against a real query planner.

```mermaid
flowchart TD
    A["Do we need a vector database?"] --> B{"Is retrieval quality<br/>even the bottleneck yet?"}
    B -- "not yet" --> C["Don't. Ship with keyword search<br/>or a flat in-process index<br/>and measure first."]
    B -- yes --> D{"Is the query naturally<br/>exact-match?<br/>codes, IDs, names, quotes"}
    D -- yes --> E["Keyword / BM25 wins.<br/>Vector search is worse at this."]
    D -- no --> F{"Already running Postgres,<br/>and under ~10M vectors?"}
    F -- yes --> G["pgvector.<br/>One system, real joins,<br/>transactional consistency."]
    F -- no --> H{"Tens of millions plus,<br/>or need per-tenant shards,<br/>or independent scaling?"}
    H -- yes --> I["Dedicated store<br/>Qdrant / Milvus / Weaviate"]
    H -- no --> G

    classDef ask fill:#fef3c7,stroke:#d97706,color:#3d2a05
    classDef good fill:#d4f4dd,stroke:#2d7a4a,color:#0f2e1d
    classDef info fill:#dbeafe,stroke:#2563eb,color:#0f2444
    classDef rare fill:#ede9fe,stroke:#7c3aed,color:#2a1a4d
    class A info
    class B,D,F,H ask
    class C,G good
    class E info
    class I rare
```

### 1.2 Where vector search is genuinely worse

Dense retrieval is a similarity engine, not a lookup engine. It is beaten, badly, whenever the user's intent is exact:

- **Identifiers** — an error code, an order number, a SKU, a function name. The embedding of `ERR_5521` is near the embedding of `ERR_5522`, which is exactly wrong.
- **Rare tokens** — a product name the embedding model never saw in training has no meaningful position in the space.
- **Negation and quantities** — "invoices *over* £10,000 *not* from Q3" is a filter, not a similarity.
- **Exhaustive recall** — "every document mentioning this clause" is a keyword problem. ANN search is approximate by construction; it is the wrong tool when a miss is a compliance failure.

This is the argument for hybrid retrieval in §4, and the reason a system that is purely dense is almost always leaving quality on the table.

### 1.3 The thresholds that actually justify a dedicated store

Reach for a purpose-built vector database when you can point at one of these, not before:

| Signal | Why it forces the move |
|---|---|
| Tens of millions of vectors and growing | Index build time and memory start dominating your primary database |
| Vector workload competing with transactional load | Retrieval spikes shouldn't slow down checkout |
| Per-tenant physical isolation required | Some stores give you a shard per tenant; a `WHERE` clause is not isolation |
| Need to scale query capacity independently of storage | Storage-compute separation (§7.4) is a real architectural win |
| Advanced retrieval as a first-class feature | Multi-vector, late interaction, and built-in fusion are work you'd otherwise build yourself |

---

## 2. What a database adds that an index does not

[F04](./foundations/F04-embeddings-and-vector-indexes.md) explains how an HNSW graph finds neighbours. A library implementing that — FAISS being the canonical one — gives you exactly that and nothing else. Everything in the gap between "an index" and "a system you can run" is what you are buying:

| Concern | Index library | Vector database |
|---|---|---|
| Persistence | You serialise it yourself | Durable, with a write-ahead log |
| Updates and deletes | Often rebuild-only | Incremental, with tombstones |
| Metadata filtering | Not present | First-class, and query-planned |
| Concurrency | Your problem | Handled |
| Replication and HA | Your problem | Built in |
| Multi-tenancy | Your problem | Shards, namespaces, or partitions |
| Backup / point-in-time restore | Your problem | Supported |
| Access control | Your problem | RBAC / IAM |

The practical reading: use FAISS when the index is small, read-mostly, rebuilt on a schedule, and lives inside one process. The moment you need concurrent writes, deletes that take effect, or a second replica, you have started writing a database, and you should stop and use one.

---

## 3. Designing the collection

This is where the decisions with the longest half-life get made, usually in ten minutes and without much thought.

### 3.1 The dimension is a lock-in

A collection is created with a fixed vector dimension and a fixed distance metric. Changing the embedding model changes the dimension, and there is no migration — you re-embed the entire corpus and rebuild. On a large corpus that is real money and real time.

So decide the embedding model *before* you build the index, evaluate it on your own data ([F04](./foundations/F04-embeddings-and-vector-indexes.md) covers reading MTEB without over-trusting it), and assume you will change it once anyway — which is why §8.7's migration playbook exists.

### 3.2 One collection per embedding model

Do not mix vectors from different models in one collection. Distances between them are meaningless. When you need two representations of the same content — a dense vector and a sparse one, or a small Matryoshka prefix and a full vector — use a store that supports **named vectors on the same point**, so one logical record carries several representations and stays consistent.

### 3.3 Metadata is what decides whether filtering is fast

The payload you attach is not documentation; it is the query surface. Fields you will regret not having:

```python
payload = {
    "tenant_id": "acme",            # isolation + the most selective filter you have
    "doc_id": "handbook-2026-07",   # for deletion and dedup at document granularity
    "chunk_index": 12,              # for reassembling context in order
    "source_uri": "s3://...",       # provenance, for citations
    "content_hash": "sha256:...",   # skip re-embedding unchanged chunks
    "acl": ["group:eng", "user:42"],# document-level permissions, enforced at query time
    "updated_at": 1785000000,       # recency boosts and staleness detection
    "model_version": "v3-large",    # so a half-migrated index is detectable
    "lang": "en",
}
```

Two of these earn their place immediately. **`content_hash`** turns re-ingestion from "re-embed everything" into "re-embed what changed", which is the difference between an hourly refresh and a nightly one. **`model_version`** is what lets you tell, during a migration, whether a given row is old or new — without it, a partially-migrated collection is indistinguishable from a corrupt one.

Index the fields you filter on. An unindexed payload filter degrades into a scan, and on a store where filtering interacts with the ANN graph, it degrades into something worse (§5).

---

## 4. Retrieval that actually works

### 4.1 Pure dense search is a baseline, not a design

A single ANN query over one dense vector is where everyone starts and where quality plateaus fast. Production retrieval is a **funnel**: retrieve broadly and cheaply, then narrow with progressively more expensive and more accurate stages.

```mermaid
flowchart TD
    Q["User query"] --> D["Dense ANN search<br/>top 100<br/>semantic, fuzzy"]
    Q --> S["Sparse / BM25 search<br/>top 100<br/>exact terms, IDs, rare words"]
    D --> F["Fusion<br/>RRF or DBSF<br/>one ranked list"]
    S --> F
    F --> R["Cross-encoder rerank<br/>top 100 to top 10<br/>expensive, most accurate"]
    R --> C["Context assembly<br/>docs/05 owns what<br/>happens from here"]

    classDef start fill:#dbeafe,stroke:#2563eb,color:#0f2444
    classDef cheap fill:#d4f4dd,stroke:#2d7a4a,color:#0f2e1d
    classDef mid fill:#fef3c7,stroke:#d97706,color:#3d2a05
    classDef costly fill:#ede9fe,stroke:#7c3aed,color:#2a1a4d
    class Q start
    class D,S cheap
    class F mid
    class R costly
    class C start
```

Each stage exists because the one before it is cheap enough to run wide and not accurate enough to trust.

### 4.2 Hybrid retrieval and fusion

Dense and sparse retrieval fail in opposite directions — dense misses exact tokens, sparse misses paraphrase — so combining them is close to free quality. The problem is that their scores are not comparable: a BM25 score of 14.2 and a cosine similarity of 0.83 have no shared scale.

**Reciprocal Rank Fusion** solves this by throwing away the scores and using only the ranks. Elasticsearch states the formula plainly as `score = sum(1 / (k + rank))` across the queries, with `rank_constant` defaulting to **60** (minimum 1) and controlling how much influence lower-ranked documents get. Elastic's framing of why it works is the right one: it "requires no tuning, and the different relevance indicators do not have to be related to each other."

Qdrant exposes the same idea through its Query API's `prefetch` mechanism, with RRF available alongside **Distribution-Based Score Fusion** (DBSF), which normalises each retriever's score distribution using 3-sigma endpoints rather than discarding magnitude. Note that Qdrant documents its RRF constant `k` as defaulting to **2**, not 60 — the constant is a tuning knob, not a universal value, so read your store's own docs rather than assuming.

The rule of thumb: **RRF when you don't trust the scores' magnitudes** (almost always, and it needs no tuning). **DBSF when you do** and want a strong match to outrank a merely-present one.

### 4.3 Reranking is the highest-leverage stage

A bi-encoder — the model producing your stored embeddings — encodes the query and the document *separately*, which is what makes precomputed indexing possible and also what limits its accuracy. A **cross-encoder** reranker sees the query and document *together* and scores the pair directly. It is far more accurate and far too slow to run over a corpus, which is exactly why it belongs at the end of a funnel, over 50–200 candidates.

Cohere's Rerank is the common managed option: you send a query plus candidate documents and get back each document's index and a relevance score, ordered most to least relevant, with `top_n` to cap the return. Their guidance is to format structured records as YAML strings rather than JSON for best results.

If you add one thing to a mediocre RAG system, add reranking. It routinely recovers more quality than swapping the embedding model, and unlike a model swap it requires no re-indexing.

### 4.4 Multi-stage retrieval with cheap first passes

The same funnel logic applies *inside* the vector search. Qdrant's nested `prefetch` supports three explicit patterns worth knowing:

- **Quantized → full precision.** Search the compressed index wide, rescore the survivors against the original vectors (§7.2).
- **Matryoshka cascade.** [Matryoshka Representation Learning](https://arxiv.org/abs/2205.13147) trains embeddings coarse-to-fine, so the first *d* dimensions are themselves a usable lower-dimensional embedding — the paper reports up to 14× smaller embeddings at equal accuracy for retrieval, with no additional inference cost. In practice: search on a 64-dimension prefix, then rescore on 128, then on the full vector.
- **Dense → late interaction.** Use a cheap dense vector to get candidates, then rescore with a multi-vector model like ColBERT that keeps a vector per token and scores by maximum similarity per query term.

All three trade a little recall in the first pass for a large reduction in the work the accurate pass has to do.

---

## 5. Filtering, and the bug everyone hits

You want "the ten most similar chunks **belonging to this tenant**." How the store combines that filter with the ANN search decides whether you get ten good results, ten bad ones, or three.

[F04](./foundations/F04-embeddings-and-vector-indexes.md) owns the mechanism of pre- versus post-filtering. The operational symptom is worth stating here because it is so recognisable:

::: danger The over-filtering failure
With naive post-filtering, the index returns its top *k* by similarity, *then* the filter is applied. If your filter is selective — one tenant out of five hundred — most of those *k* are discarded and you return three results instead of ten. The system does not error. Retrieval quality just collapses, and only for the tenants with less data.
:::

pgvector's fix for this is worth knowing by name because it is the reference solution. Version 0.8.0 added **iterative index scans**: when an initial scan doesn't satisfy the query's conditions, it keeps searching the index until it does, bounded by a configurable ceiling.

```sql
SET hnsw.iterative_scan = strict_order;
SET hnsw.max_scan_tuples = 20000;

SELECT doc_id, content
FROM chunks
WHERE tenant_id = 'acme'
ORDER BY embedding <=> $1
LIMIT 10;
```

The equivalent settings for IVFFlat are `ivfflat.iterative_scan` and `ivfflat.max_probes`. The same release also improved cost estimation so the planner picks the index more sensibly when a filter is present.

Dedicated stores approach this differently — Qdrant's payload indexes let the filter participate in the graph traversal rather than being applied after it — but the question to ask any vector store is identical: *what happens when my filter is very selective?* If the answer is "you get fewer results", you need pre-filtering or iterative scanning, not a bigger `k`.

---

## 6. Real time

### 6.1 The write path and what "fresh" costs

An interactive system usually needs new documents searchable in seconds, not overnight. Three things are in tension: freshness, recall, and write throughput.

```mermaid
flowchart LR
    A["Document changes"] --> B["Chunk<br/>F05 owns this"]
    B --> C{"content_hash<br/>unchanged?"}
    C -- yes --> D["Skip.<br/>The cheapest embedding<br/>is the one you don't compute."]
    C -- no --> E["Embed<br/>batched"]
    E --> F["Upsert<br/>batched, idempotent on chunk id"]
    F --> G["Searchable<br/>after index insert"]
    A --> H["Document deleted"] --> I["Delete by doc_id filter<br/>tombstone until compaction"]

    classDef info fill:#dbeafe,stroke:#2563eb,color:#0f2444
    classDef ask fill:#fef3c7,stroke:#d97706,color:#3d2a05
    classDef good fill:#d4f4dd,stroke:#2d7a4a,color:#0f2e1d
    classDef warn fill:#fde2e2,stroke:#c0392b,color:#3d1210
    class A,B,E,F,G info
    class C ask
    class D good
    class H,I warn
```

Two properties make this survivable in production. **Idempotency**: key each point on a deterministic chunk id (`doc_id:chunk_index`) so a replayed batch overwrites rather than duplicates — without it, a retried ingest silently doubles your corpus and skews every result. **Batching**: upserting one point per network call is the difference between an ingest finishing in minutes and in days.

### 6.2 Deletes are not instant, and that is a compliance problem

Most vector stores implement deletion as a tombstone: the point is marked deleted and filtered from results, with the space reclaimed later during compaction. For correctness that is fine. For a right-to-erasure request it is not — "filtered from results" is not "erased" (§8.4). Know your store's compaction behaviour before you promise a deletion SLA.

### 6.3 A latency budget

For an interactive RAG endpoint targeting roughly one second to first token, the retrieval half has to fit in a few hundred milliseconds. Write the budget down before you build, because every stage in §4 wants to spend it:

| Stage | Typical budget | First thing to cut |
|---|---|---|
| Embed the query | 10–30 ms | Cache embeddings for repeated queries |
| Dense ANN search | 10–50 ms | Lower `ef`, accept a little recall loss |
| Sparse / BM25 search | 5–30 ms | Run it in parallel with the dense search, not after |
| Fusion | < 5 ms | Nothing — it's free |
| Rerank (50–100 docs) | 50–200 ms | Rerank fewer candidates; this is the usual overrun |
| Context assembly | 5–20 ms | — |

The two structural wins: **run dense and sparse retrieval concurrently** (they're independent — `asyncio.gather`, [F01](./foundations/F01-python-for-ai-engineering.md) §3.2), and **treat rerank depth as your main latency dial**, because it is the one stage whose cost scales linearly with a number you choose.

---

## 7. Scaling

### 7.1 Do the memory arithmetic first

Raw vector memory is the calculation nobody does until the bill arrives:

```
vectors × dimensions × 4 bytes (float32)
```

Ten million vectors at 1,536 dimensions is about **61 GB** before the index. An HNSW graph adds its own overhead on top — the per-node link structure governed by `M` ([F04](./foundations/F04-embeddings-and-vector-indexes.md)) — so budget meaningfully more than the raw figure. That number, not query volume, is usually what decides your instance size.

### 7.2 Quantization is the main lever

Quantization trades a little recall for a lot of memory, and it has moved decisively from research to default practice. Qdrant's own figures, as a representative ladder:

| Method | Compression | Stated trade-off |
|---|---|---|
| Scalar (float32 → int8) | ~4× | Error "usually less than 1%" — the safe default |
| TurboQuant (v1.18.0+) | 8× to 32× by bit depth | Random rotation before compression; asymmetric — stored vectors compress, queries stay full precision |
| Binary | up to 32× | Up to 40× speedup; best on high-dimensional, centred vectors |
| Product | up to 64× | Slower distance computation, more accuracy loss than scalar |

The accuracy recovery knob is **oversampling with rescoring**: retrieve more candidates than you need using the quantized index, then re-score those candidates against the original full-precision vectors. You pay a little latency and get most of the lost recall back — the same two-stage principle as §4.4, applied inside the index.

Start at scalar quantization. It is close to free. Go further only when memory is genuinely the binding constraint, and measure recall on your own data ([F04](./foundations/F04-embeddings-and-vector-indexes.md)) each time you turn the dial.

### 7.3 Sharding and replication

**Shards** split the collection so it exceeds one machine's memory and so queries parallelise; a query fans out and results are merged. **Replicas** are copies for availability and read throughput. They solve different problems and both cost memory — a 61 GB collection with two replicas is 183 GB resident, which is exactly the arithmetic teams forget when they enable HA.

Shard on the field that appears in nearly every query. For a multi-tenant system that is the tenant, which conveniently also co-locates each tenant's data (§8.1).

### 7.4 Storage-compute separation

The architecture the large-scale stores have converged on is disaggregation. Milvus is the clearest example: fully separated storage and compute, with an access layer of stateless proxies, a coordinator managing topology and scheduling, stateless worker nodes split into streaming nodes (real-time writes), query nodes (historical data from object storage), and data nodes (compaction and indexing), over meta storage, object storage, and a write-ahead log.

Why this matters to you rather than to the vendor: it means **query capacity and stored data scale independently**. A corpus that grows without a matching rise in query volume costs you object storage, not more query nodes — and stateless workers make Kubernetes deployment and recovery straightforward. If your workload is a large, slow-growing corpus with spiky query traffic, this shape fits it far better than a monolithic node.

---

## 8. Enterprise implementation

This is the section that separates a demo from something that survives a security review.

### 8.1 Three tenant-isolation models

| Model | How | Isolation | Scales to | The risk |
|---|---|---|---|---|
| **Shared collection + filter** | One collection, `tenant_id` in the payload, filter on every query | Logical only | Very many tenants | **One missing filter leaks everything.** Must be enforced centrally |
| **Collection / shard per tenant** | Each tenant gets its own shard or collection | Physical | Hundreds to thousands | Per-collection overhead; slow global queries |
| **Database per tenant** | Separate instance per tenant | Total | Tens | Operationally expensive; the answer for regulated or very large customers |

Qdrant recommends the first as the default — "a single collection per embedding model with payload-based partitioning" — and warns that many collections create resource overhead, reserving multiple collections for cases with few users needing isolation. Critically, it offers `is_tenant` on a keyword index (v1.11.0+), which tells the storage layer to **co-locate one tenant's vectors together** so queries become sequential reads instead of random seeks. That single flag is what makes the shared-collection model perform.

Weaviate takes the opposite default: **one shard per tenant**, with tenants in ACTIVE, INACTIVE, or OFFLOADED states so cold tenants can be moved off expensive storage entirely. For a product with thousands of mostly-idle customers, that tiering is a direct cost lever.

::: danger The shared-collection failure mode
If isolation is "every query includes a tenant filter", then isolation is one forgotten `WHERE` clause away from a cross-tenant data breach. Never let application code construct the filter ad hoc. Force every query through a single repository function that takes the tenant from the authenticated request context and injects the filter itself — and enforce it in a second layer too (§8.2).
:::

### 8.2 Defence in depth with row-level security

If you are on pgvector, PostgreSQL gives you enforcement the application cannot forget. **Row-Level Security** restricts which rows a query can see, in addition to normal `GRANT` privileges, and once enabled it is **default-deny** — with no policy, no rows are visible.

```sql
ALTER TABLE chunks ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON chunks
    USING (tenant_id = current_setting('app.tenant_id'));
```

The application sets `app.tenant_id` from the authenticated session, and the database enforces the boundary on every query, including ones a developer wrote by hand at 2 a.m.

Two caveats that matter in practice, both from the Postgres docs. **Superusers and roles with `BYPASSRLS` always bypass row security** — so your application must not connect as one. And **table owners bypass RLS as well** unless you explicitly set `ALTER TABLE ... FORCE ROW LEVEL SECURITY`. A policy you never tested from the application's actual role is a policy you have not verified.

### 8.3 Document-level permissions

Tenant isolation is coarse. Inside a tenant, users usually have different entitlements, and retrieval must respect them — otherwise your assistant becomes an extremely efficient way to exfiltrate documents a user could not otherwise open.

Store an `acl` array on each chunk and filter against the caller's resolved groups at query time. Two rules make this safe:

- **Filter at retrieval, never after generation.** Once an unauthorised chunk is in the prompt, the model may quote it. Post-hoc redaction is not a control.
- **Permissions change; embeddings don't.** If ACLs live in another system, they drift. Either re-sync them on a schedule or resolve permissions at query time against the source of truth and pass them in as a filter.

### 8.4 Embeddings are personal data

The question that stops deployments: *if a user invokes their right to erasure, is deleting the source document enough?*

Treat the answer as no. An embedding is derived from the source text, and embedding-inversion research has repeatedly shown that meaningful content can be recovered from vectors. Regulators treat derived data as personal data. The practical consequences:

- **Delete the vectors too**, not just the row in the system of record. This is why `doc_id` in the payload (§3.3) is not optional — it is your deletion key.
- **Know when the tombstone becomes an erasure.** §6.2's compaction lag is the gap between "no longer returned" and "no longer present", and a deletion SLA has to account for it.
- **Backups contain vectors.** An erasure request that does not reach your backups is not complete; align the retention window and be able to state it.
- **Treat the store as in-scope** for data residency and encryption requirements. It holds the same information the source documents do.

### 8.5 Backup and disaster recovery

Ask three questions and write the answers down:

1. **RPO** — how much recent indexing can you lose? Often generous, *provided* you can re-ingest.
2. **RTO** — how long to be searchable again? Restoring a snapshot is minutes; rebuilding an index from source is hours to days on a large corpus.
3. **Can you rebuild from source at all?** If the source documents and the `content_hash`/`doc_id` mapping still exist, the vector store is a derived artifact and re-buildable. If the store is your only copy of the chunk text, it is a system of record and needs system-of-record treatment.

That third question is the one to settle at design time. **Keep chunk text in your primary database and treat the vector store as derived.** It converts a catastrophic data-loss scenario into a slow but survivable rebuild.

### 8.6 Capacity and cost modelling

Cost is driven by resident memory (§7.1), not query volume, for most dedicated stores. A defensible model needs: vector count, dimensions, quantization factor, replica count, and expected growth. Then compare against the alternatives honestly — including the newest tier, §10.3's object-storage-backed option, which changes the arithmetic for low-query-rate corpora.

### 8.7 Zero-downtime re-indexing

You will change embedding models, dimensions, or index parameters. Doing it in place means a window where some rows are old and some are new, and results during that window are wrong in a way nobody notices. The standard playbook avoids that entirely:

```mermaid
flowchart TD
    A["Live: alias 'chunks'<br/>points at chunks_v1"] --> B["Create chunks_v2<br/>new model, new dimension"]
    B --> C["Backfill v2 from source<br/>reading chunk text from the<br/>primary DB, not from v1"]
    C --> D["Dual-write<br/>new changes go to BOTH"]
    D --> E["Evaluate recall on v2<br/>against a golden set"]
    E --> F{"v2 at least<br/>as good?"}
    F -- no --> G["Fix and re-backfill.<br/>v1 still serving. No impact."]
    F -- yes --> H["Atomically repoint<br/>alias to chunks_v2"]
    H --> I["Keep v1 for one<br/>rollback window, then drop"]
    G --> C

    classDef info fill:#dbeafe,stroke:#2563eb,color:#0f2444
    classDef ask fill:#fef3c7,stroke:#d97706,color:#3d2a05
    classDef good fill:#d4f4dd,stroke:#2d7a4a,color:#0f2e1d
    classDef warn fill:#fde2e2,stroke:#c0392b,color:#3d1210
    class A,B,C,D info
    class E,F ask
    class H,I good
    class G warn
```

Three details make it work. **Never migrate v1 → v2 by reading v1** — if v1 is subtly wrong you have faithfully copied the defect; backfill from the source of truth. **Dual-write during backfill**, or every document that changes mid-migration is lost. And **evaluate before the swap**, on a golden query set with known-correct answers, because "the new model is better on MTEB" is not evidence about your corpus.

If your store lacks aliases, put the indirection in your own config — a single `active_collection` value your service reads. The pattern matters more than the feature.

---

## 9. Operating it

Measure recall on your own data — [F04](./foundations/F04-embeddings-and-vector-indexes.md) owns the method, and it is the only number that tells you whether tuning helped. Beyond that, the signals worth alerting on:

| Signal | Why | A bad sign |
|---|---|---|
| Results-returned distribution | Catches over-filtering (§5) | A rising share of queries returning fewer than `k` |
| p95 / p99 query latency | Users feel the tail | Divergence from p50 — usually a hot shard or a cold tenant |
| Index freshness lag | Silent staleness | Ingest-to-searchable time creeping up |
| Memory headroom | Cliff, not slope | Approaching resident limits — the next spike evicts or OOMs |
| Zero-result rate by tenant | Tenant-specific breakage | One tenant at a much higher rate than the rest |

The one to instrument first is the results-returned distribution. It is the only cheap signal that catches §5's over-filtering, and that failure is otherwise invisible: no error, no latency change, just quietly worse answers for your smallest customers.

---

## 10. What's new

::: warning Dated section
Verified 2026-08-02. This section ages fastest in the chapter — treat it the way you treat [chapter 09](./09-state-of-the-market.md), and re-verify before relying on any specific claim. The re-verification checklist is at §10.6.
:::

### 10.1 Vector search became a feature, not a category

The strongest trend is absorption. Postgres, and the general-purpose databases generally, now do vector search well enough that "which vector database?" is the wrong first question. pgvector reached **0.8.6** on 2026-07-29, is available on managed Postgres across the major clouds, and its 0.7.0 line added `halfvec` (half-precision storage), `sparsevec` (for high-dimensional sparse vectors), `binary_quantize`, and indexing of the `bit` type — quantization primitives inside Postgres. The dedicated stores compete now on scale, tenancy, and advanced retrieval, not on the existence of ANN search.

### 10.2 Quantization went mainstream

What was a specialist technique is now a default. The notable recent move is toward higher compression at acceptable recall — Qdrant's TurboQuant (v1.18.0+) advertises up to 32× compression with strong recall across most embedding models, using random rotation before compression and an asymmetric scheme where stored vectors are compressed but query vectors stay full precision. Combined with oversampling and rescoring (§7.2), the memory cost of a large index has fallen substantially.

### 10.3 Object-storage-backed vector search

A genuinely new cost tier. **Amazon S3 Vectors** introduces vector buckets and vector indexes as first-class S3 concepts, with no infrastructure to provision, strongly consistent writes, IAM control under a distinct `s3vectors` namespace, and automatic optimisation of vector data as it changes.

The performance envelope is the point, and AWS is explicit about it: sub-second latency for infrequent queries and **as low as 100 ms for more frequent** ones, with the service "ideal for workloads where queries are less frequent." That is far slower than an in-memory index — and irrelevant for an archive you query occasionally, where the cost difference is large. It also integrates as a Bedrock Knowledge Bases vector store and can export snapshots to OpenSearch Serverless when you need high QPS.

The design consequence: **query frequency is now a first-class architectural input**, not just corpus size. A rarely-queried corpus no longer needs to sit in RAM.

### 10.4 Filtered search finally works properly

Over-filtering (§5) was the field's most common silent failure for years. pgvector's iterative index scans in 0.8.0, and equivalent filter-aware traversal in the dedicated stores, mean the default behaviour is now much closer to correct. If your mental model of vector filtering is "it returns fewer results than you asked for and you live with it", that model is out of date — but check your version, because the fix is recent enough that plenty of running deployments predate it.

### 10.5 Retrieval got multi-stage by default

Hybrid retrieval plus reranking is now table stakes rather than an optimisation, and the stores have absorbed the plumbing. Qdrant's Query API expresses fusion, nested multi-stage prefetch, Matryoshka cascades, and ColBERT-style late interaction as first-class query constructs, with formula queries (v1.14.0+) composing final scores from prefetch results, payload fields, and decay functions — so recency and popularity boosts stop being application code.

### 10.6 How to re-verify this section

1. Check pgvector's `CHANGELOG.md` for the current version and any new type or index support.
2. Check your store's quantization docs — compression ratios and method names change release to release.
3. Re-check whether object-storage-backed vector search has changed its latency envelope or gained competitors.
4. Re-read your store's filtering documentation and confirm what happens under a highly selective filter *in the version you run*.
5. Re-run your own recall evaluation ([F04](./foundations/F04-embeddings-and-vector-indexes.md)). Every claim above is about defaults; only your numbers are about your system.

---

## Sources & further reading

Verified live on 2026-08-02. This chapter carries more sources than the 6–12 norm for the same reason chapter 09 does: it spans several products, and each product claim is cited to that product's own documentation rather than to a comparison.

- [pgvector — CHANGELOG](https://github.com/pgvector/pgvector/blob/master/CHANGELOG.md) — current version 0.8.6, iterative index scans in 0.8.0, and the `halfvec` / `sparsevec` / `binary_quantize` additions in 0.7.0, referenced in §5 and §10.1.
- [pgvector](https://github.com/pgvector/pgvector) — HNSW vs IVFFlat, the distance operators, and the SQL surface referenced in §1 and §5.
- [Row Security Policies — PostgreSQL](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) — RLS as default-deny, `CREATE POLICY`, and the superuser / `BYPASSRLS` / table-owner bypass caveats in §8.2.
- [Reciprocal Rank Fusion — Elasticsearch](https://www.elastic.co/docs/reference/elasticsearch/rest-apis/reciprocal-rank-fusion) — the RRF formula, `rank_constant` default of 60, and why it needs no tuning, referenced in §4.2.
- [Hybrid and Multi-Stage Queries — Qdrant](https://qdrant.tech/documentation/concepts/hybrid-queries/) — the Query API, `prefetch`, RRF and DBSF, and the quantized / Matryoshka / ColBERT multi-stage patterns in §4.2 and §4.4.
- [Quantization — Qdrant](https://qdrant.tech/documentation/guides/quantization/) — scalar, binary, product, and TurboQuant compression ratios, plus oversampling and rescoring, referenced in §7.2 and §10.2.
- [Multitenancy — Qdrant](https://qdrant.tech/documentation/guides/multiple-partitions/) — the single-collection-with-payload-partitioning recommendation and the `is_tenant` co-location index, referenced in §8.1.
- [Multi-tenancy — Weaviate](https://docs.weaviate.io/weaviate/manage-collections/multi-tenancy) — one shard per tenant and the ACTIVE / INACTIVE / OFFLOADED states, referenced in §8.1.
- [Milvus Architecture Overview](https://milvus.io/docs/architecture_overview.md) — disaggregated storage and compute, and the access / coordinator / worker / storage layering in §7.4.
- [Working with S3 Vectors and vector buckets — AWS](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors.html) — vector buckets and indexes, the stated latency envelope, strong consistency, and the `s3vectors` IAM namespace, referenced in §10.3.
- [Rerank — Cohere](https://docs.cohere.com/docs/rerank-overview) — reranking as a second stage, its query-plus-documents input and relevance-score output, referenced in §4.3.
- [Matryoshka Representation Learning — arXiv 2205.13147](https://arxiv.org/abs/2205.13147) — coarse-to-fine embeddings and the up-to-14× size reduction claim used in §4.4.

## Hands-on project idea

Build one corpus and make it demonstrably better four times, measuring at each step — the point is the deltas, not the finished system.

Start with roughly 50,000 chunks in Postgres with pgvector, a `tenant_id`, a `doc_id`, and a `content_hash`. Write a golden set of about 50 queries with known-correct document ids; everything below is scored against it as recall@10.

**Step 1 — baseline.** Pure dense search. Record recall. **Step 2 — reproduce the bug.** Add a selective `tenant_id` filter for a tenant holding ~1% of the corpus and watch the result count drop below 10 (§5). Fix it with `hnsw.iterative_scan` and confirm recall recovers. **Step 3 — hybrid.** Add a Postgres full-text index, run BM25 and dense retrieval concurrently, fuse with RRF, and re-score. Include some exact-identifier queries in the golden set so you can see the queries dense search could never answer. **Step 4 — rerank.** Add a cross-encoder over the top 100 and measure both the recall gain and the latency cost against §6.3's budget.

Then do the enterprise half. Enable row-level security and prove it: connect as the application role and confirm a query with no explicit tenant filter returns only that tenant's rows — then confirm it *fails* to protect you when connected as the table owner without `FORCE ROW LEVEL SECURITY` (§8.2). Finally, run §8.7's migration end to end: build a second collection with a different embedding model, backfill from source, dual-write, evaluate against the same golden set, and swap. If the new model scores worse on your corpus than the old one despite ranking higher on public benchmarks, you have learned the most valuable thing in this chapter.
