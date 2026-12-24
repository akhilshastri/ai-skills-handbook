---
description: "How vector search works: embedding geometry, cosine vs dot product, HNSW, IVF and PQ indexes, and the trade-offs between recall, latency and memory."
---

# Embeddings & Vector Indexes

## Overview

`docs/05` walks through the RAG pipeline — chunk, embed, retrieve, rerank, generate — as a sequence of design decisions. What it doesn't do, deliberately, is open up what "vector search" is actually doing once you call it: what an embedding geometrically *is*, why cosine similarity and dot product are sometimes the same computation and sometimes aren't, and — the part with the most leverage and the least intuition — how an approximate nearest-neighbor index manages to search millions or billions of vectors in milliseconds without ever computing the exact answer. This doc is the read path: given a query vector and an index someone already built, how do you get the right neighbors back, quickly, without silently losing correctness along the way. (The write path — chunking, parsing, keeping the index fresh as source documents change — belongs to `docs/foundations/F05-document-ingestion-and-index-freshness.md`.) Get the index internals here right and every recall/latency/memory tradeoff you'll make configuring a self-hosted or managed vector index stops being a cargo-culted default.

## What you'll be able to do after this doc

- Explain what an embedding vector represents geometrically, and when dot product and cosine similarity produce identical rankings versus different ones
- Choose an embedding model's dimensionality with an actual understanding of what it buys and what it costs
- Read an MTEB leaderboard score without over-trusting an aggregate number that may not reflect your task
- Explain HNSW's graph structure and what `M`, `ef_construction`, and `ef_search` each trade off
- Explain IVF's coarse-quantization approach and what `nprobe` trades off
- Explain what product quantization compresses and what it costs in recall
- Identify the pre-filtering vs. post-filtering trap before it silently returns fewer than *k* results in production
- Measure recall@k on your own data instead of trusting a vendor's benchmark number unverified

## Embeddings: what a vector actually encodes

An embedding model maps a piece of text (or an image, or any other input) to a fixed-length vector of real numbers, trained so that geometric closeness between vectors approximates semantic closeness between the inputs. The training objective that produces this property is typically **contrastive**: pull the embeddings of semantically related pairs together, push unrelated pairs apart, over enormous numbers of examples. Nothing about any single dimension of that vector is individually meaningful — "coordinate 47" has no human-readable label — the semantics live entirely in the relative geometry between vectors, not in any one coordinate.

### Dot product vs. cosine similarity

Two vectors' **dot product** is the sum of their elementwise products — it's sensitive to both the angle between the vectors and their magnitudes. **Cosine similarity** is the dot product normalized by both vectors' magnitudes, which makes it sensitive to angle only:

```python
import numpy as np

def dot(a, b):
    return np.dot(a, b)

def cosine(a, b):
    return np.dot(a, b) / (np.linalg.norm(a) * np.linalg.norm(b))

# If every vector in the index is pre-normalized to unit length, dot
# product IS cosine similarity — the normalization is already baked in,
# so there's no division left to do at query time.
v = np.random.randn(768)
v_unit = v / np.linalg.norm(v)
assert np.isclose(np.linalg.norm(v_unit), 1.0)
```

This is why the choice matters in practice, not just mathematically: many embedding APIs return unit-normalized vectors by default (or you normalize them yourself once, at ingest time), and if every vector in your index is unit length, a plain dot-product index gives you cosine-equivalent rankings at a lower per-comparison cost — no runtime normalization needed. If vectors aren't normalized, dot product implicitly rewards larger magnitudes, which can correlate with things you didn't intend to rank by (like text length); cosine is the safer default unless you have a specific reason to want magnitude to carry meaning.

### What dimensionality buys and costs

More dimensions let an embedding encode finer semantic distinctions, but every additional dimension costs memory linearly (a 1536-dimension float32 vector is twice the storage of a 768-dimension one) and adds compute to every similarity comparison, linearly as well. Past a point, higher dimensionality can also work against you: in very high-dimensional spaces, distances between points tend to concentrate — most pairs of points end up looking roughly equidistant — which makes an ANN index's job of distinguishing "close" from "far" genuinely harder, not just more expensive. Dimensionality is a real three-way trade against retrieval quality, storage, and query cost jointly, not a "bigger is strictly better" knob. Some newer embedding models support truncating a vector to fewer dimensions after the fact with limited quality loss, which lets you trade a bit of recall for a large storage reduction without re-embedding your entire corpus.

## Choosing an embedding model

Beyond dimensionality, three things matter most when picking a model:

- **Max sequence length** — every embedding model has a maximum input length it was trained on; content beyond that limit gets silently truncated or requires the model to compress more meaning into the same fixed-size vector than it was trained to. Long documents need chunking regardless (`docs/foundations/F05-document-ingestion-and-index-freshness.md` owns chunk-size strategy) — but chunk sizes still need to respect the embedding model's own sequence limit, not just what's "reasonable" for retrieval.
- **Domain fit** — general-purpose embeddings trained mostly on web text underperform domain-specific ones (legal, code, medical, multilingual) on in-domain retrieval, sometimes substantially. A fast sanity check before committing to a model: embed a handful of known-similar and known-dissimilar pairs from your own data and confirm the similarity gap matches your intuition before you build an entire index around it.
- **Update cost** — switching embedding models later means re-embedding your entire corpus, since vectors from two different models aren't comparable to each other. This makes the initial choice higher-stakes than it looks; validate on your own data (see the recall-measurement section below) before committing at scale.

### Reading a benchmark like MTEB without over-trusting it

MTEB (Massive Text Embedding Benchmark) aggregates dozens of datasets across many task types — retrieval, classification, clustering, semantic similarity, reranking — and many languages, into one leaderboard score per model. The trap: a high *average* score can hide mediocre performance on the one task type and domain you actually care about, because it's an average across tasks that may have nothing to do with your use case. If you're building RAG, look specifically at the **Retrieval** task subset score for a model, not the overall average — and treat even that as a starting shortlist, not a final answer, since public leaderboards are also subject to a real risk of models being tuned against the benchmark's known datasets over time. The only benchmark score that fully reflects your workload is the one you measure yourself, on your own data (see the last section of this doc).

## ANN index internals

Exact nearest-neighbor search — compare the query against every vector in the index — guarantees the correct answer but scales linearly with index size, which becomes too slow past a few hundred thousand vectors for interactive latency. **Approximate nearest-neighbor (ANN)** indexes trade a small, tunable amount of accuracy for orders-of-magnitude faster search. The three approaches below solve this differently, and understanding the mechanism is what lets you tune them instead of guessing at defaults.

### HNSW: graph layers, `M`, and `ef`

Hierarchical Navigable Small World (HNSW) builds a multi-layer graph over the vectors. The bottom layer contains every vector, densely connected to its nearest neighbors; each layer above it contains a sparser subset of those vectors, connected by longer-range links — structurally similar to a skip list. A query starts at an entry point in the top (sparsest) layer, greedily walks toward the closest node it can find at that layer, then drops down one layer and repeats, narrowing in on the right neighborhood before doing a wider, more careful search at the dense bottom layer.

```mermaid
flowchart TD
    EP[Entry point] --> L2["Top layer — few nodes,<br/>long-range links"]
    L2 -->|greedy walk to<br/>closest node| L1["Middle layer — more nodes"]
    L1 -->|greedy walk,<br/>drop one layer| L0["Base layer — all nodes,<br/>densely connected"]
    L0 -->|expand ef_search<br/>candidates| CAND[Candidate list]
    CAND --> TOPK["Sort by true distance,<br/>return top k"]
```

| Parameter | What it controls | What a higher value trades |
|---|---|---|
| `M` | max edges per node, per layer | more memory and slower index build, for better recall |
| `ef_construction` | candidate list size while *building* the graph | slower index build, for a higher-quality graph (better recall at a given `ef_search`) |
| `ef_search` | candidate list size while *querying* | slower queries, for higher recall |

pgvector's HNSW implementation exposes exactly these three knobs (`m`, `ef_construction`, `ef_search`), with `ef_search` set at query time — the one you'll tune most often, since it's a pure recall/latency trade you can adjust without rebuilding the index.

### IVF: coarse quantization and `nprobe`

Inverted File index (IVF) takes a different approach: cluster the vector space into a fixed number of coarse cells (via k-means, typically), and store each vector under the cell whose centroid it's closest to — an "inverted list" per cell, the same idea as an inverted index in text search but over vector space instead of terms. At query time, IVF doesn't scan every vector; it finds the `nprobe` cells whose centroids are closest to the query, then does an exact (or PQ-compressed) scan only within those cells.

| Parameter | What it controls | What a higher value trades |
|---|---|---|
| `nlist` — number of coarse cells | how finely the space is partitioned at index-build time | finer partitioning, at the cost of coarse-quantizer training time and per-query overhead of scoring more cell centroids |
| `nprobe` — cells searched per query | how many cells are actually visited at query time | more cells searched = closer to brute-force accuracy, at the cost of query latency |

The failure mode to know about: if the query's true nearest neighbors happen to sit in a cell that wasn't among the `nprobe` cells selected, IVF misses them entirely, no matter how exact the in-cell scan is — recall in IVF is bounded first by cell selection, only second by in-cell search quality. (The same implementation named above for HNSW calls these two knobs `lists` and `probes` instead — same mechanism, different label.)

### Product quantization: compressing vectors

Product Quantization (PQ) solves a different problem: memory, not search structure. It splits each vector into several sub-vectors, and independently quantizes each sub-vector to the nearest of a small, learned set of centroids (via k-means run separately per sub-space) — so instead of storing full-precision floats, you store one short integer code per sub-vector, indicating which centroid it's closest to. A 768-dimension float32 vector (3,072 bytes) compressed with, say, 96 sub-vectors and 256 centroids per sub-space needs only 96 bytes — one byte per sub-vector code. Distance computation against a PQ-compressed vector is approximate (comparing the query against precomputed per-centroid distance tables rather than reconstructing the original vector), which costs recall relative to exact search, but the memory savings let you fit indexes that wouldn't otherwise fit in RAM at all. IVF and PQ are frequently combined — coarse clustering for candidate selection, PQ compression for compact in-cell storage and fast approximate distance — which is exactly the IVF+PQ design popularized by Meta's FAISS library.

### The three-way trade: recall, latency, memory

Every choice above is really the same trade, made differently:

| Approach | Recall | Query latency | Memory |
|---|---|---|---|
| Brute-force (flat) | Exact (100%) | Highest — scans every vector | Full vectors, no index overhead |
| HNSW | High, tunable via `ef_search` | Low — graph walk avoids scanning everything | High — graph edges add memory on top of the vectors themselves |
| IVF (uncompressed) | Tunable via `nprobe` | Low-to-medium | Medium — vectors stored in full, but only a subset scanned per query |
| IVF + PQ | Lower, tunable | Very low | Very low — vectors compressed to short codes |

There is no universally "best" index — only a point on this trade you've chosen deliberately (or, more often, inherited from a default you never examined).

## Metadata filtering: pre-filtering vs. post-filtering

Real queries usually aren't pure vector similarity — "find similar documents *where status = published*" combines a vector search with a structured filter. How that combination happens is a genuine correctness trap, not just a performance detail.

```mermaid
flowchart LR
    subgraph PostFilter["Post-filtering (naive)"]
        PQ[Query] --> PANN["ANN search,<br/>top k = 10"]
        PANN --> PF[Apply metadata filter]
        PF --> PR["Return matches<br/>(can be fewer than k)"]
    end

    subgraph PreFilter["Filtered / pre-filtered ANN"]
        QQ[Query] --> QF["Apply metadata filter<br/>to the candidate set first"]
        QF --> QANN["ANN search restricted<br/>to the filtered subset"]
        QANN --> QR["Return up to k<br/>from eligible candidates"]
    end
```

**Post-filtering** runs the ANN search first — asking for the top *k* nearest neighbors with no awareness of the filter — and only then discards the results that fail the metadata condition:

```python
# Post-filtering: ask the ANN index for k results, THEN drop the ones
# that fail the metadata filter.
candidates = ann_index.search(query_vector, k=10)
filtered = [c for c in candidates if c.metadata["status"] == "published"]
# len(filtered) can land anywhere from 0 to 10, depending on how selective
# the filter is — nothing about the search itself knew to compensate.
```

If the filter is selective (only 10% of documents are `published`), the top-10 nearest neighbors by raw vector distance might contain zero matches — you asked for 10 results and got back none, even though 10 genuinely relevant, filter-passing documents exist elsewhere in the index. **Pre-filtering** (or a filter-aware ANN implementation) applies the metadata condition first, restricting the candidate set the vector search runs over, so the *k* returned are guaranteed to satisfy the filter as long as *k* eligible candidates exist at all. The cost is usually implementation complexity: pre-filtering can disrupt how a pure graph- or cluster-based ANN index works, since those structures are usually built assuming search happens over the *whole* indexed set — which is why some engines fall back to brute-force scanning within the filtered subset, or maintain filter-aware index variants specifically to avoid that fallback.

::: warning
Don't assume a vector search API that accepts a `filter` parameter returns exactly *k* results. Check whether it's pre-filtering or post-filtering under the hood — if it's post-filtering (many are, by default, for performance reasons), a selective filter can silently return fewer results than requested, and a naive caller that doesn't check `len(results)` will quietly serve degraded answers with no error raised anywhere.
:::

## Measuring recall on your own data

A benchmark number — MTEB, a vendor's published recall@k, an ANN-benchmarks result — describes performance on someone else's data distribution. Measuring it on your own is a short, worthwhile exercise:

```python
def recall_at_k(approx_results, exact_results, k):
    # approx_results / exact_results: one ID list per query
    hits = 0
    for approx, exact in zip(approx_results, exact_results):
        hits += len(set(approx[:k]) & set(exact[:k]))
    return hits / (k * len(exact_results))

# exact_results comes from a brute-force scan over the same vectors —
# a flat index with no approximation — computed once as ground truth
# over a sample of real queries drawn from your actual traffic or eval set.
```

Run this with a sample of real (or realistic) queries against both your tuned ANN index and a brute-force flat index over the same data, and you get a number that reflects your embedding model, your data distribution, and your actual index configuration — not a vendor's. It also gives you the feedback loop for tuning `ef_search` or `nprobe`: increase them until recall@k on your own data clears the bar you need, and stop there rather than over-paying in latency for headroom you don't need.

## Where this shows up in the handbook

- `docs/11-vector-databases.md` — the operational layer directly above this doc: choosing a store, designing the collection, hybrid retrieval and reranking, multi-tenancy, and running it in production. This doc explains what's inside the index; chapter 11 explains what to do with it.
- `docs/05-llm-application-development.md` — the RAG pipeline's retrieval step (embed the query, vector search, optional hybrid BM25, rerank) assumes the index internals this doc explains.
- `docs/08-system-and-data-architecture-patterns.md` — the managed-vs-self-hosted vector database decision (pgvector or otherwise) sits on top of the index types this doc covers; this doc explains what's actually inside either choice.
- `docs/foundations/F05-document-ingestion-and-index-freshness.md` — the write-path sibling doc: chunking and parsing decisions that determine what actually gets embedded and indexed.
- `docs/foundations/F03-inside-the-model.md` — embeddings are produced by transformer-family models that share the attention mechanism explained there.

## Sources & further reading

- [Efficient and robust approximate nearest neighbor search using Hierarchical Navigable Small World graphs](https://arxiv.org/abs/1603.09320) — the original HNSW paper.
- [Billion-scale similarity search with GPUs](https://arxiv.org/abs/1702.08734) — the FAISS paper; covers IVF coarse quantization and product quantization (PQ), including their combination.
- [MTEB: Massive Text Embedding Benchmark](https://arxiv.org/abs/2210.07316) — the benchmark referenced in the model-selection section above.
- [ANN-Benchmarks: A Benchmarking Tool for Approximate Nearest Neighbor Algorithms](https://arxiv.org/abs/1807.05614) — a standardized recall-vs-latency benchmarking methodology across ANN algorithms.
- [pgvector](https://github.com/pgvector/pgvector) — official docs for the HNSW (`m`, `ef_construction`, `ef_search`) and IVFFlat (`lists`, `probes`) parameters referenced above.
- [The Missing WHERE Clause in Vector Search](https://www.pinecone.io/learn/vector-search-filtering/) — a clear walkthrough of the pre-filtering vs. post-filtering mechanism and why post-filtering can under-return.

## Hands-on project idea

Take a few thousand short text passages (a Wikipedia dump sample, or your own notes), embed them with a small open embedding model, and build three indexes over the same vectors: a brute-force flat index, an HNSW index, and an IVF index (any ANN library that supports all three works). Write the `recall_at_k` function above, generate 50–100 realistic queries, and measure recall@10 for HNSW and IVF against the flat index as ground truth. Then sweep `ef_search` (HNSW) and `nprobe` (IVF) across a few values each and plot recall against measured query latency for both — you should see the same recall/latency curve shape the trade-off table above describes, but with your own numbers. Finally, add a metadata field to a subset of your documents, implement both a post-filtering and a pre-filtering query path, and construct a query where post-filtering visibly returns fewer than *k* results while pre-filtering doesn't.
