---
description: "Build the write path for RAG: parsing PDFs, HTML and tables, choosing chunk boundaries, adding metadata, re-indexing changes and handling deletions."
---

# Document Ingestion & Index Freshness

## Overview

Every RAG system in `docs/05` assumes chunks already exist, are the right size, and represent the source of truth accurately. None of that is automatic — it's the output of an ingestion pipeline that has to solve problems most tutorials skip past: PDFs that hide their text behind scanned images, tables that make no sense once flattened into a sentence, and documents that get edited or deleted in the source system with nothing telling your index to catch up. This is the **write path** into a retrieval system — parsing raw documents, deciding where to cut them into chunks, attaching the metadata that makes retrieval useful, and keeping the whole thing in sync as the source changes. It's unglamorous compared to picking an embedding model or tuning a reranker, but in practice it's where most retrieval quality problems actually originate: a chunk boundary that lands mid-table, a stale document nobody deleted, three near-duplicate copies of the same page crowding out everything else in the top-k. Get ingestion wrong and no amount of reranking downstream fixes it.

## What you'll be able to do after this doc

- Choose a parsing strategy for PDFs, HTML, and tables that preserves document structure instead of flattening it into lossy prose
- Design chunk boundaries that respect headings, code blocks, and tables instead of cutting through them at a fixed character count
- Decide what metadata to capture at ingest time, and explain why adding it later is expensive
- Build incremental re-indexing that detects changed and deleted source documents instead of re-embedding an entire corpus on every run
- Detect near-duplicate documents before they inflate retrieval results
- Reason about index staleness as a measurable property, not a vague worry

## Why ingestion is the write path

`docs/05` covers the **read path**: given chunks that already exist in a vector store, how do you retrieve, rerank, and generate a grounded answer from them. `F04-embeddings-and-vector-indexes.md` covers how those chunks are indexed for fast approximate search once they're vectors. Both assume the chunks are already correct. This doc is about how they get created in the first place, and how they stay correct as the underlying documents change — the pipeline that runs *before* a single query is ever issued.

```mermaid
flowchart LR
    S[Source systems] --> P[Parse]
    P --> C[Chunk]
    C --> M[Attach metadata]
    M --> E[Embed]
    E --> IDX[(Index)]
    S -->|rescan or change feed| CH{Changed since<br/>last run?}
    CH -->|new or edited| P
    CH -->|deleted| DEL[Delete existing<br/>chunks from index]
    DEL --> IDX
    CH -->|unchanged| Skip[Skip]
```

## Parsing real documents

Parsing is where most ingestion time actually goes, because real documents don't arrive as clean plain text.

### PDFs: text layers, scanned pages, and multi-column layouts

A PDF has no native concept of "paragraph" or "table" — it's positioned glyphs on a page. Extraction has two fundamentally different paths depending on how the PDF was produced:

- **Text-layer extraction** — if the PDF was generated from a document (not scanned), the text is embedded and can be pulled out directly and cheaply. This is the fast path and should be your default when it's available.
- **OCR** — a scanned page (or a photographed document saved as PDF) has no embedded text at all, only pixels. You have to run optical character recognition, which is slower, more error-prone, and needed only when the fast path finds nothing extractable.

A production parser has to detect which situation it's in per page, not per document — a scanned cover page bolted onto an otherwise text-layer PDF is common. Layered on top of that: **multi-column layouts** confuse naive extraction, because reading left-to-right across the physical page jumps between unrelated columns instead of following one column down and then the next across. Layout-aware extraction (using a trained layout-detection model rather than raw glyph order) is what gets reading order right; **headers and footers** repeated on every page (page numbers, document titles, confidentiality notices) need to be stripped, or they show up verbatim in every chunk from that document, adding noise that dilutes the embedding.

::: tip
Treat parsing strategy as a decision your pipeline makes per document (or per page), not a global setting — "does this page have an extractable text layer, and does it have more than one column" determines the right strategy far more reliably than the file extension.
:::

### HTML: stripping boilerplate before it becomes a chunk

An HTML page is mostly not the content you want: navigation bars, cookie banners, related-article widgets, and footers all render as text if you extract naively. Strip this boilerplate *before* chunking, not after — once a nav-bar fragment is embedded inside a chunk alongside real content, you can't cleanly remove it without re-parsing from source. The rule of thumb is the same as PDF header/footer stripping: anything that repeats identically across many pages on the same site is a boilerplate candidate, not content.

### Tables: the hardest case

A table encodes a two-dimensional relationship — this value belongs to this row *and* this column. Flattening it into a linear sentence or an unstructured chunk of text either loses that relationship or requires deliberate work to preserve it. Two workable approaches:

1. **Row-wise serialization** — turn each row into a self-contained sentence that repeats the column headers, so each row (or small group of rows) is independently meaningful even if retrieved without the rest of the table: *"Product: Widget A. Q1 revenue: 120k. Q2 revenue: 140k."* This makes individual rows retrievable on their own.
2. **Atomic table blocks** — keep the table intact (as Markdown or HTML) and treat it as a single chunk regardless of your normal size policy, rather than letting a size-based splitter cut through it.

Either way, the failure mode to avoid is a **chunk boundary landing mid-table**: the resulting chunk has data cells with no header context, or half a row, and nothing about that chunk *looks* broken — it's syntactically valid text that silently misleads both the embedding model and the generator reading it later. This is one of the most common ways a naive ingestion pipeline degrades RAG quality without ever throwing an error. Tools built specifically for this problem (layout-analysis and table-structure-recognition models, rather than plain text extraction) exist precisely because getting table boundaries right from raw PDF or HTML is genuinely hard to do with string heuristics alone.

## Chunk boundary strategy

`docs/05` owns chunk *size* — the 200–800 token range and the tradeoffs around it. This section owns where the cut actually goes.

**Naive fixed-width splitting** cuts a document every N characters (with some overlap) regardless of what's at that position. It's simple and fast, and it's also what silently produces the mid-sentence, mid-code-block, and mid-table breakage described above.

**Structure-aware splitting** instead respects the document's own structure: split along headings first, then sections, then paragraphs, falling back to sentence- or fixed-width splitting only within a leaf section that's still too large for one chunk. Code blocks and tables are treated as atomic units that never get split internally, even if that means a chunk exceeds the target size. The common implementation pattern (used by most structure-aware splitters) is recursive: try the largest semantic unit first, and only fall back to a smaller one if it doesn't fit.

```python
# Simplified structure-aware splitting: try structural boundaries
# first, fall back to size-based splitting only within a leaf section.
def split_document(sections, max_tokens):
    chunks = []
    for section in sections:                       # headings define sections
        if section.is_atomic:                       # table or code block
            chunks.append(section)                   # never split internally
        elif token_count(section.text) <= max_tokens:
            chunks.append(section)
        else:
            chunks.extend(split_by_paragraph(section, max_tokens))
    return chunks
```

Attach the heading path each chunk came from (e.g. `"Billing > Refunds > Partial Refunds"`) as metadata — see the next section — so a chunk retrieved in isolation still carries the context of where it sits in the document, even without its neighbors.

## Metadata to attach at ingest time

Capture this at ingestion, when you still have the original document in hand:

- **Source** — the URI, file path, or system record the content came from, so a citation can point somewhere real
- **Section path** — the heading hierarchy (see above), so a chunk out of context still says what it's part of
- **Timestamps** — when the source was created, when it was last modified, and when it was ingested — three different dates that matter for different reasons
- **Permissions / tenant** — who is allowed to see this content, if the corpus spans multiple customers or access levels
- **Content hash** — a hash of the normalized source content, used for change detection (below) and to make re-ingestion idempotent

::: warning
Retrofitting metadata later is expensive, because by the time you notice it's missing, the original document context is usually one step removed from the chunk sitting in your vector store — recovering it means re-parsing the source from scratch, not editing the index in place. Permissions metadata is the sharpest version of this problem: if a chunk was ingested without a tenant or access-level tag, an agent has no mechanical way to know it shouldn't surface that chunk to a different customer, and you won't find out until it does.
:::

## Incremental re-indexing

Re-embedding an entire corpus on every ingestion run works for a demo and falls over the moment the corpus is large or the source changes frequently. Incremental re-indexing processes only what actually changed.

### Detecting changed documents

The standard mechanism is a content hash stored alongside each document's ID in a docstore. On each ingestion run, compute the hash of the (normalized) current content and compare it to the stored hash: unchanged content is skipped entirely, changed content gets reprocessed. This is far cheaper than diffing full text and works regardless of what changed.

```python
# Skip reprocessing anything whose content hasn't changed since last run
for doc in scan_source():
    current_hash = hash_content(doc.text)
    stored_hash = docstore.get_hash(doc.id)
    if current_hash == stored_hash:
        continue  # unchanged, nothing to do
    chunks = split_document(doc)
    reindex(doc.id, chunks)               # delete old chunks, insert new ones
    docstore.set_hash(doc.id, current_hash)
```

Where the source system supports it, prefer a **change feed** (a webhook, a "modified since" API, or database change-data-capture) over a full rescan-and-hash-compare — it's cheaper and lets ingestion react immediately instead of on the next scheduled sweep.

### Update vs. re-embed

When a document's content hash changes, don't patch the chunk's text in place while leaving its old vector untouched — that produces a chunk whose stored vector no longer matches its stored text, which is worse than doing nothing. Treat every update as **delete the old chunks for that document, then insert freshly parsed and embedded ones.**

### Deletion: the commonly missed step

This is the part naive ingestion pipelines most often skip entirely: when a document is removed from the source system, nothing automatically tells the index. Its chunks stay exactly where they are, and the agent keeps retrieving and citing content that no longer exists anywhere else — indistinguishable at query time from a fresh, valid chunk, and silent until someone notices the agent is citing something that was deprecated months ago.

::: danger
If your ingestion pipeline only ever adds and updates, you have a slow leak: every deleted or superseded source document becomes permanent contamination in your retrieval results. Deletion detection has to be a first-class part of the pipeline, not an afterthought.
:::

The standard mechanism: on each run, collect the set of document IDs currently live in the source system, diff it against the set of document IDs present in your docstore/index, and delete (tombstone) anything in the index that's no longer in the live set. This is the same "known set minus current cursor" pattern used to sync any two systems — nothing RAG-specific about it, which is exactly why it's easy to forget to build.

## Staleness and near-duplicate documents

**Staleness** is the gap between what the index says and what the source currently says, and it's a direct function of refresh cadence: a weekly batch job leaves up to a week of drift on a fast-changing source (a pricing page, an incident status doc). Two mitigations: trigger ingestion on source-side change events instead of relying purely on polling, and surface the `source_updated_at` / `ingested_at` metadata to whatever consumes retrieval results, so a stale answer is at least labeled as such rather than presented as timeless fact.

**Near-duplicate documents** are a quieter problem: the same content ingested from more than one place (a wiki page and its PDF export, two versions of a doc with a paragraph changed) means the same fact occupies multiple slots in the top-k results, crowding out genuinely different content — and reranking downstream can't fix this, because it's not scoring on the signal that's broken. Detect near-duplicates before or during ingestion. **MinHash over shingled text** (with locality-sensitive hashing to avoid all-pairs comparison) is the standard mechanism for doing this at scale — it approximates document-level similarity cheaply enough to run over a large corpus, rather than embedding-comparing every pair.

## Where this shows up in the handbook

- `docs/05-llm-application-development.md` — owns the read path: chunk sizing, hybrid dense+BM25 retrieval, reranking, and grounded generation over the chunks this pipeline produces.
- `docs/foundations/F04-embeddings-and-vector-indexes.md` — owns ANN index internals and embedding model choice for the vectors this pipeline writes.
- `docs/08-system-and-data-architecture-patterns.md` — owns the event-driven infrastructure (queues, DLQs) an ingestion pipeline runs on at scale.
- `docs/07-software-engineering-practices-for-ai.md` — owns the CI/eval gating that should catch a retrieval regression caused by an ingestion bug.

## Sources & further reading

- [Index - Docling](https://docling-project.github.io/docling/) — open-source document parser with layout analysis and table-structure recognition for PDFs and other formats.
- [Partitioning — Unstructured](https://docs.unstructured.io/open-source/core-functionality/partitioning) — PDF extraction strategies (`fast`, `hi_res`, `ocr_only`, `auto`) and their tradeoffs on text layers, scanned pages, and tables.
- [Text splitter integrations — LangChain Docs](https://docs.langchain.com/oss/python/integrations/splitters) — structure-based vs. length-based text splitting approaches.
- [Build an unstructured data pipeline for RAG — Databricks](https://docs.databricks.com/aws/en/agents/tutorials/ai-cookbook/quality-data-pipeline-rag) — parsing, cleaning, chunking, and metadata extraction across an ingestion pipeline.
- [Ingestion Pipeline — LlamaIndex](https://developers.llamaindex.ai/python/framework/module_guides/loading/ingestion_pipeline/) — docstore-based hash comparison for incremental, idempotent ingestion.
- [Finding near-duplicates with Jaccard similarity and MinHash — Nelson Elhage](https://blog.nelhage.com/post/fuzzy-dedup/) — the mechanics of MinHash/LSH for scalable near-duplicate detection.

## Hands-on project idea

Build an incremental ingestion pipeline over a small mixed-format corpus (a few PDFs, one with a table; a few HTML pages; a few Markdown files):

1. Parse each format appropriately — layout-aware for PDFs, boilerplate-stripped for HTML — and treat any table as an atomic block.
2. Chunk with structure-aware boundaries, attaching source, section path, content hash, and timestamp metadata to every chunk.
3. Embed and index everything, then run the pipeline a second time with no changes and confirm nothing gets reprocessed.
4. Edit one document, delete another, and add a near-duplicate of a third, then re-run. Confirm: the edited document's old chunks are gone and replaced, the deleted document's chunks are gone entirely, and the near-duplicate is flagged rather than silently inflating retrieval results.
