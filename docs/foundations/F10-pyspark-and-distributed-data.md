---
description: "PySpark for AI engineers: when you need Spark, the execution model, shuffles and skew, Arrow UDFs, Structured Streaming and reading the Spark UI."
---

# PySpark & Distributed Data Processing

## Overview

Everything else in this handbook assumes your data fits on one machine. Usually it does. But the corpus behind a serious RAG system, the event log behind an agent's evaluation harness, or the feature table behind a model that has been in production for two years eventually stops fitting, and at that point the tools change shape entirely. Spark is the mature answer to that problem, and PySpark is how Python reaches it. The thing to understand is that PySpark is not "Pandas for big data" — it is a Python client that builds a query plan and hands it to a JVM cluster, and almost every performance surprise comes from forgetting that a process boundary sits in the middle. This doc is about the execution model on the other side of that boundary, the serialization tax you pay to cross it, and the specific pattern that matters most for AI work: running a model over a corpus too large to loop through. `docs/03` owns Pandas and NumPy; `F05` owns chunking and index freshness. This doc owns what changes when one machine is no longer enough.

## Prerequisites

Only if these are unfamiliar:

- [F01 — Python for AI Engineering](./F01-python-for-ai-engineering.md) — generators and iterators, which is the shape `mapInPandas` works in.
- [F05 — Document Ingestion & Index Freshness](./F05-document-ingestion-and-index-freshness.md) — only for section 7, where Structured Streaming becomes the industrial version of that doc's write path.

## What you'll be able to do after this doc

- Say honestly whether a job needs Spark at all, and reach for DuckDB or Polars when it doesn't.
- Explain the driver/executor split, why transformations are lazy, and what forces a shuffle.
- Read a job as jobs → stages → tasks and predict where the stage boundaries fall.
- Recognise the three ways PySpark code kills the driver, `toPandas()` being the most common.
- Diagnose partition skew and fix it, and know what Adaptive Query Execution already fixes for you.
- Choose between a native expression, a Pandas UDF, and a plain Python UDF, and quantify why that ordering matters.
- Embed or classify a corpus of millions of documents with `mapInPandas`, loading the model once per partition rather than once per row.
- Open the Spark UI on a slow job and know which numbers to look at first.

---

## 1. First, do you actually need Spark?

Spark's floor is high. A cluster costs money, a JVM sits between you and your data, stack traces cross a language boundary, and job startup is measured in tens of seconds. That overhead is worth it at genuine scale and pure loss below it.

The single-node ceiling has risen enormously. DuckDB will happily run analytical SQL over a few hundred gigabytes of Parquet on a laptop with a working set larger than RAM; Polars does the same with a DataFrame API and multi-core execution. Machines with half a terabyte of memory are a rental away. A great many "big data" jobs are a few hundred gigabytes, run once a day, and finish faster on one big machine than a cluster can schedule them.

```mermaid
flowchart TD
    A["How big is the working set,<br/>honestly?"] --> B{"Fits in RAM<br/>on one machine?"}
    B -- yes --> C["Pandas or Polars<br/>Zero infrastructure"]
    B -- no --> D{"Fits on one machine's<br/>DISK as Parquet?"}
    D -- yes --> E["DuckDB or Polars<br/>lazy / streaming<br/>Still zero cluster"]
    D -- no --> F{"Multi-TB, or already<br/>on a Spark platform,<br/>or needs streaming?"}
    F -- yes --> G["Spark<br/>Now the overhead pays"]
    F -- no --> E

    classDef question fill:#fef3c7,stroke:#d97706,color:#3d2a05
    classDef simple fill:#d4f4dd,stroke:#2d7a4a,color:#0f2e1d
    classDef heavy fill:#ede9fe,stroke:#7c3aed,color:#2a1a4d
    classDef start fill:#dbeafe,stroke:#2563eb,color:#0f2444
    class A start
    class B,D,F question
    class C,E simple
    class G heavy
```

The honest cases for Spark: the data genuinely does not fit on one machine, you need fault-tolerant streaming with exactly-once semantics, or your organisation already runs a Spark platform (Databricks, EMR, Dataproc) and swimming upstream costs more than the overhead does. That last reason is not cynical — it is usually the real one, and it is legitimate.

Apache Spark 4.2.0 is the current release (2026-07-14), alongside maintained 4.1.x and 4.0.x lines. Spark 4 is built exclusively against Scala 2.13 and requires Java 17 or later — worth checking before you plan a migration.

---

## 2. The execution model

### 2.1 Driver and executors

A Spark application is a **driver** — your Python process, running `main()` and holding the `SparkSession` — and a set of **executor** processes on worker nodes, acquired through a cluster manager (Standalone, YARN, or Kubernetes). The driver schedules; the executors compute and hold data. Executors live for the whole application and run tasks in multiple threads.

The consequence that bites: **the driver is one machine.** Anything you pull back to it — `collect()`, `toPandas()`, a large broadcast — has to fit in the driver's memory. The cluster's terabytes are irrelevant to that.

### 2.2 Lazy evaluation, and what triggers work

Transformations (`select`, `filter`, `join`, `withColumn`, `groupBy`) build a logical plan and compute nothing. Only an **action** (`count`, `collect`, `write`, `show`, `toPandas`) submits a job.

```python
df = spark.read.parquet("s3://corpus/documents/")   # nothing runs
filtered = df.filter(df.lang == "en")               # nothing runs
counts = filtered.groupBy("source").count()         # still nothing
counts.write.parquet("s3://out/counts/")            # NOW the whole plan executes
```

This is why timing a PySpark line tells you nothing, and why an error in a `filter` surfaces at the `write` several lines later.

### 2.3 Jobs, stages, tasks, and the shuffle boundary

Each action spawns a **job**. Spark splits the job into **stages**, and each stage into **tasks** — one task per partition, which is the actual unit sent to an executor.

Stage boundaries are drawn at **shuffles**. A narrow transformation (`filter`, `select`, `withColumn`) needs only the partition it is looking at, so it fuses into the current stage. A wide transformation (`groupBy`, `join`, `distinct`, `repartition`, any window function) needs rows from every partition, so all data must be written to disk, redistributed across the network, and re-read.

```mermaid
flowchart TD
    subgraph Stage1["Stage 1 — narrow, fused into one pass"]
        R["read.parquet"] --> F1["filter"] --> S1["select"] --> W["write shuffle files"]
    end
    SH["SHUFFLE<br/>disk write + network + disk read<br/>the expensive boundary"]
    subgraph Stage2["Stage 2 — after redistribution"]
        RD["read shuffle files"] --> AGG["groupBy / agg"] --> OUT["write output"]
    end
    W --> SH --> RD

    classDef narrow fill:#d4f4dd,stroke:#2d7a4a,color:#0f2e1d
    classDef shuffle fill:#fde2e2,stroke:#c0392b,color:#3d1210
    classDef io fill:#dbeafe,stroke:#2563eb,color:#0f2444
    class R,RD io
    class F1,S1,AGG narrow
    class W,OUT io
    class SH shuffle
```

Almost all Spark tuning is "cause fewer shuffles, or make the shuffles smaller." Filter before you join, not after. Select only the columns you need before a wide operation, so less data crosses the network. Broadcast the small side of a join so there is no shuffle at all.

### 2.4 The three ways to kill the driver

```python
pdf = spark.read.parquet("s3://corpus/").toPandas()   # 1. pulls EVERYTHING to the driver
rows = df.collect()                                    # 2. same, as a list of Row objects
big = spark.sparkContext.broadcast(huge_dict)          # 3. driver must hold it, then ship it
```

`toPandas()` is by far the most common, because it is what you reach for when you want to inspect something. The Arrow guide is explicit that `toPandas()` and `toArrow()` collect all records to the driver and should only be used on a small subset of the data. Use `df.limit(1000).toPandas()` when you mean "let me look at this", and `df.show()` when you mean "print a few rows."

---

## 3. The DataFrame API, Catalyst, and AQE

PySpark's DataFrame API is a description of *what* you want. Catalyst, Spark's optimizer, decides *how*: reordering filters, pruning columns, pushing predicates down into the file scan so unmatched Parquet row groups are never read at all.

This is the reason to prefer built-in functions over Python code wherever possible: `F.lower(F.col("text"))` is a native expression Catalyst can see through and optimise, while an equivalent Python UDF is an opaque box it must call row by row (section 5).

**Adaptive Query Execution** re-optimises the plan mid-flight using real runtime statistics, and has been on by default since Spark 3.2. It does three things worth knowing by name:

| AQE feature | What it fixes | Key setting |
|---|---|---|
| Coalescing shuffle partitions | The default `spark.sql.shuffle.partitions` of **200** producing hundreds of tiny tasks on small data | `spark.sql.adaptive.coalescePartitions.enabled` (default true), targeting `advisoryPartitionSizeInBytes` (default 64 MB) |
| Sort-merge → broadcast join | A join planned as a shuffle when one side turns out small enough to broadcast | `spark.sql.adaptive.autoBroadcastJoinThreshold` |
| Skew join optimization | One giant partition making the whole stage wait | `spark.sql.adaptive.skewJoin.enabled` (default true), `skewedPartitionFactor` 5.0, `skewedPartitionThresholdInBytes` 256 MB |

The practical upshot: much of the manual partition tuning in older Spark advice is now obsolete. Check AQE is enabled before you hand-tune anything, and re-measure after.

---

## 4. Partitions and skew

A partition is the unit of parallelism — one partition, one task, one core. Two failure modes matter.

**Too many small partitions** means task-scheduling overhead dominates actual work. Symptom: thousands of tasks each finishing in milliseconds. AQE's coalescing usually handles it now.

**Skew** means one partition is vastly larger than the rest. The stage's duration is its slowest task, so 199 tasks finish in seconds and one runs for forty minutes while the cluster idles. This happens whenever you group or join on a key with a wildly uneven distribution — a `tenant_id` where one customer is a hundred times bigger than the rest, or a `null` that swallows every unmatched row.

`repartition` and `coalesce` are not interchangeable:

```python
df.repartition(200, "tenant_id")   # full shuffle, even distribution, expensive
df.coalesce(10)                    # merges partitions, NO shuffle, cheap, can leave skew
```

Use `coalesce` to reduce partitions before writing (fewer output files); use `repartition` when you genuinely need redistribution.

When AQE's skew handling isn't enough — typically on a `groupBy` rather than a join — **salting** spreads a hot key across several partitions by adding a random suffix, aggregating twice:

```python
from pyspark.sql import functions as F

salted = df.withColumn("salt", (F.rand() * 16).cast("int"))
partial = salted.groupBy("tenant_id", "salt").agg(F.sum("tokens").alias("partial"))
total = partial.groupBy("tenant_id").agg(F.sum("partial").alias("tokens"))
```

The hot key's work now spreads across sixteen tasks instead of one, at the cost of a second, much smaller aggregation.

---

## 5. UDFs and the serialization tax

### 5.1 Why a Python UDF is slow

Executors are JVM processes. Your Python function is not. Every plain Python UDF call means: serialize the row from JVM memory, pipe it to a Python worker process, deserialize, run your function, serialize the result, pipe it back, deserialize into JVM memory. **Per row.** Catalyst also cannot see inside it, so it optimises nothing across the boundary.

**Apache Arrow** fixes the transport half. Arrow is a columnar in-memory format both sides understand, so data crosses in batches with no per-row serialization. `spark.sql.execution.arrow.pyspark.enabled` defaults to true, and `spark.sql.execution.arrow.maxRecordsPerBatch` defaults to 10,000 records per batch.

```mermaid
flowchart TD
    subgraph Native["Native expression — fastest"]
        N1["F.lower(F.col('text'))"] --> N2["Runs in the JVM.<br/>Catalyst optimises it.<br/>No boundary crossed."]
    end
    subgraph Pandas["Pandas UDF — good"]
        P1["@pandas_udf"] --> P2["Arrow batches<br/>~10k rows at a time"] --> P3["Vectorised pandas op<br/>in Python worker"]
    end
    subgraph PyUDF["Plain Python UDF — slowest"]
        U1["@udf"] --> U2["Serialize ONE row"] --> U3["Python worker"] --> U4["Serialize back"] --> U2
    end

    classDef best fill:#d4f4dd,stroke:#2d7a4a,color:#0f2e1d
    classDef ok fill:#dbeafe,stroke:#2563eb,color:#0f2444
    classDef bad fill:#fde2e2,stroke:#c0392b,color:#3d1210
    class N1,N2 best
    class P1,P2,P3 ok
    class U1,U2,U3,U4 bad
```

The ordering to internalise: **native expression > Pandas UDF > Python UDF.** Reach down the list only when the level above genuinely cannot express what you need.

### 5.2 Pandas UDFs

A Pandas UDF receives a `pd.Series` and returns one, so your code is vectorised and the transport is batched:

```python
import pandas as pd
from pyspark.sql.functions import pandas_udf

@pandas_udf("long")
def token_estimate(text: pd.Series) -> pd.Series:
    return (text.str.len() / 4).astype("int64")

df = df.withColumn("est_tokens", token_estimate(df.text))
```

### 5.3 The one that matters for AI: `mapInPandas`

Here is the problem this section exists for. You have fifty million documents and you need an embedding for each. A Pandas UDF is closer, but you still want to load the model *once per partition*, not once per batch and certainly not once per row.

`mapInPandas` maps an iterator of `pd.DataFrame` to another iterator of `pd.DataFrame`. Because your function receives an iterator, anything you do before the loop happens once per partition — which is exactly the hook for loading a model:

```python
from collections.abc import Iterator
import pandas as pd

def embed_partition(batches: Iterator[pd.DataFrame]) -> Iterator[pd.DataFrame]:
    # Runs ONCE per partition, not per batch and not per row.
    from sentence_transformers import SentenceTransformer
    model = SentenceTransformer("all-MiniLM-L6-v2")

    for batch in batches:
        batch["embedding"] = list(model.encode(batch["text"].tolist(), batch_size=64))
        yield batch

embedded = documents.repartition(256).mapInPandas(
    embed_partition,
    schema="doc_id string, text string, embedding array<float>",
)
embedded.write.mode("overwrite").parquet("s3://corpus/embeddings/")
```

Three details carry the weight. The import and model load sit *before* the `for`, so they cost once per task. `repartition(256)` sets how many tasks run concurrently, which is how you control GPU or memory pressure. And the schema is declared explicitly, because Spark must know the output shape before running anything.

`applyInPandas` is the sibling for grouped work — `df.groupBy("doc_id").applyInPandas(...)` hands you each group whole, which suits per-document chunking and reranking.

::: warning
Grouped operations load **an entire group into memory at once**, and `maxRecordsPerBatch` does not apply to them. A skewed group is therefore an out-of-memory error rather than merely a slow task. If group sizes are uneven, check the largest before choosing `applyInPandas`.
:::

Current minimums for the Arrow path are Pandas 2.2.0 and PyArrow 18.0.0. Note also that Arrow optimization can silently fall back to the non-Arrow implementation on error, controlled by `spark.sql.execution.arrow.pyspark.fallback.enabled` — a job that got mysteriously slower may have fallen back rather than failed.

---

## 6. Spark Connect

Introduced in Spark 3.4, **Spark Connect** splits the client from the driver. Your PySpark client turns DataFrame operations into unresolved logical plans, encodes them as protocol buffers, and ships them over gRPC; the server executes and streams results back as Arrow row batches.

```python
from pyspark.sql import SparkSession

spark = SparkSession.builder.remote("sc://spark-cluster:15002").getOrCreate()
```

What this buys, in the docs' framing: **stability** (a client that exhausts its memory no longer takes down the shared driver), **upgradability** (the cluster upgrades independently of client applications), and **debuggability** (connect an IDE or a notebook directly). For AI work the practical win is that a FastAPI service or an agent tool can hold a lightweight Spark client without embedding a JVM driver in the request path.

---

## 7. Structured Streaming

Structured Streaming's model is one idea: treat the stream as an **unbounded table** that rows are continuously appended to, then write the same query you would write against a static table. Spark runs it incrementally and keeps the result up to date.

```python
stream = (
    spark.readStream.format("kafka")
    .option("subscribe", "documents")
    .load()
)

(
    stream.select(parse_document("value").alias("doc"))
    .writeStream.format("delta")
    .option("checkpointLocation", "s3://checkpoints/doc-ingest/")
    .outputMode("append")
    .start()
)
```

`checkpointLocation` is not optional in practice — it is the mechanism. Together with write-ahead logs it is what provides **end-to-end exactly-once guarantees** in the default micro-batch mode, which reaches latencies as low as 100 ms. There is also a Continuous Processing mode (since 2.3) that gets to ~1 ms but only offers **at-least-once**. Take the trade seriously: for a document index, exactly-once at 100 ms is almost always the right side of it.

This is the industrial form of `F05`'s write path. That doc owns what a chunk should be and when an index goes stale; this is the machinery for doing it continuously, at volume, without reprocessing the world after a crash.

---

## 8. Reading the Spark UI

When a job is slow, open the UI and look in this order.

1. **Jobs tab** — which job is slow, and is it actually running or waiting for resources?
2. **Stages tab** — find the slow stage, then open its detail page and look at the **task duration distribution**. If the max is far above the median, you have skew (section 4).
3. **Shuffle Read/Write** on that stage — large numbers mean the shuffle is the cost. Filter and project earlier, or broadcast the small side.
4. **Shuffle spill (memory / disk)** — non-zero spill means the working set didn't fit and Spark went to disk. More memory per executor, or more partitions.
5. **Executors tab** — high **GC time** signals memory pressure. Comparing shuffle bytes across executors is a fast skew check.
6. **SQL tab** — the actual physical plan. Confirm AQE did what you assumed, and that predicate pushdown reached the scan.

The pattern to recognise: a stage where one task's duration dwarfs the rest is skew; uniformly slow tasks with heavy shuffle read is a data-volume problem; uniformly slow tasks with high GC is a memory problem. Those three have completely different fixes, and the UI tells them apart in about ninety seconds.

---

## Where this shows up in the handbook

- `docs/03-ml-frameworks-and-libraries.md` — that chapter owns Pandas and NumPy on one machine; §5.3 here is what the same work looks like when the corpus no longer fits.
- `docs/05-llm-application-development.md` — building the embedding corpus behind a RAG system at scale is §5.3's `mapInPandas` pattern.
- `docs/08-system-and-data-architecture-patterns.md` — §7's streaming ingest and §6's client/server split are the batch and streaming halves of that chapter's data architecture.
- `docs/foundations/F04-embeddings-and-vector-indexes.md` — F04 owns what an embedding *is* and how it is indexed; this doc owns producing them in bulk.
- `docs/foundations/F05-document-ingestion-and-index-freshness.md` — §7 is the continuously-running version of that doc's write path.

## Sources & further reading

- [Cluster Mode Overview — Apache Spark](https://spark.apache.org/docs/latest/cluster-overview.html) — the official description of driver, `SparkContext`, cluster manager, executors, and how jobs split into stages and tasks, referenced in §2.
- [Downloads — Apache Spark](https://spark.apache.org/downloads.html) — current release versions and the Scala 2.13 / Java 17 requirements cited in §1.
- [Performance Tuning — Spark SQL](https://spark.apache.org/docs/latest/sql-performance-tuning.html) — Adaptive Query Execution, partition coalescing, skew-join handling, and the `spark.sql.shuffle.partitions` default of 200, referenced in §3 and §4.
- [Apache Arrow in PySpark](https://spark.apache.org/docs/latest/api/python/tutorial/sql/arrow_pandas.html) — Pandas UDF types, `mapInPandas`, `applyInPandas`, Arrow configuration and batch size, and the `toPandas()` memory warning, referenced in §2.4 and §5.
- [Spark Connect Overview](https://spark.apache.org/docs/latest/spark-connect-overview.html) — the decoupled client-server architecture, gRPC/protobuf protocol, and the `sc://` remote URL, referenced in §6.
- [Structured Streaming — Apache Spark](https://spark.apache.org/docs/latest/streaming/index.html) — the unbounded-table model, checkpointing and write-ahead logs, and the exactly-once vs at-least-once trade between micro-batch and continuous modes, referenced in §7.
- [Web UI — Apache Spark](https://spark.apache.org/docs/latest/web-ui.html) — the Stages and Executors tabs, shuffle read/write, spill, and GC metrics used in §8.

## Hands-on project idea

Take a public text corpus of a few million rows — Common Crawl news, Wikipedia dumps, or any large Parquet dataset — and build an embedding pipeline that you deliberately write badly first, then fix, measuring each step.

Start with the naive version: a plain `@udf` that loads a sentence-transformer model and embeds one row at a time. Run it on a small slice and record the throughput; it will be dire, and the Spark UI will show almost all the time in Python worker overhead. Now rewrite it as `mapInPandas` with the model loaded before the batch loop, exactly as in §5.3, and measure again. Expect one to two orders of magnitude.

Then make the failure modes visible. Introduce skew by grouping on a key where one value dominates, watch a single task in the Stages tab run long after the others finish, and fix it with the salting pattern from §4. Call `toPandas()` on the full frame once, on a small cluster, and watch the driver die — then do it properly with `limit(1000)`. Finally, write the embeddings to Parquet, load them into a vector index, and compare wall-clock time and cost against doing the same job single-node with Polars. Whichever wins, you will have a defensible answer to §1's question for your own data, rather than a rule of thumb.
