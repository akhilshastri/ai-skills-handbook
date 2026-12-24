---
description: "How AI engineers use NumPy, Pandas, PyTorch, TensorFlow and scikit-learn day to day: running inference, preparing data and building reliable pipelines."
---

# Core ML Frameworks and Libraries

## Overview

An agentic AI engineer rarely trains models from scratch. The day-to-day work is different: loading a pretrained model and running inference efficiently, wrangling messy input data into the tensors a model expects, post-processing model outputs (embeddings, logits, probabilities) into something an agent's decision logic can use, and gluing all of this into a reliable pipeline that an LLM-driven agent can call. Five libraries cover almost all of that surface area: **NumPy** and **Pandas** for numerical and tabular data wrangling, **PyTorch** and **TensorFlow** for loading and running neural network models (embeddings, classifiers, rerankers, vision encoders), and **Scikit-Learn** for the classical ML components that support an agent pipeline — a lightweight intent classifier, a clustering step over embeddings, or a similarity search. You do not need to be a research scientist to use these tools well; you need to know the 20% of each library's API that shows up constantly in production agent code, and know it well enough to debug it at 2am.

## Prerequisites

These chapters stand on their own. Read the matching foundations doc only if the
topic below is unfamiliar — they are reference, not a gate.

- [Python for AI Engineering](./foundations/F01-python-for-ai-engineering.md) — for type hints and the packaging setup these examples assume.
- [Inside the Model](./foundations/F03-inside-the-model.md) — if you want to know what the model is doing between `tokenizer(...)` and the embeddings you get back.
- [PySpark & Distributed Data Processing](./foundations/F10-pyspark-and-distributed-data.md) — for when the dataset outgrows one machine and Pandas stops being an option.
- [Python Internals & Interview Scenarios](./foundations/F11-python-internals-and-interview-scenarios.md) — for why these libraries genuinely use every core despite the GIL.

## What you'll be able to do after this chapter

- Perform and reason about vectorized array operations in NumPy, and know why vectorization matters for pipeline performance.
- Load, clean, and reshape tabular data with Pandas so it's ready to feed into a model or a prompt template.
- Load a pretrained PyTorch model (from a local checkpoint or the Hugging Face Hub) and run batched inference correctly (`eval()`, `no_grad()`, device placement).
- Load a pretrained TensorFlow/Keras model (`SavedModel` or `.keras` format) and run inference through it.
- Use Scikit-Learn `Pipeline`s to combine preprocessing, a classifier, and post-processing steps (e.g., classifying agent intents, clustering embeddings, computing cosine similarity) into one reusable, testable unit.
- Explain, with a diagram, how these libraries typically compose into a single data-to-decision pipeline inside an agentic system.

---

## NumPy: the substrate underneath everything

Every tensor library — PyTorch, TensorFlow, even Pandas internally — is built on the same idea NumPy popularized: the `ndarray`, a fixed-type, contiguous block of memory that supports **vectorized** operations. The single most important habit to build is avoiding Python-level `for` loops over array elements. A loop in pure Python touches the interpreter on every iteration; a vectorized NumPy operation dispatches to compiled C code once for the whole array.

```python
import numpy as np

# Bad: Python loop, slow, doesn't scale
scores = [0.2, 0.9, 0.4, 0.7]
normalized = []
for s in scores:
    normalized.append((s - min(scores)) / (max(scores) - min(scores)))

# Good: vectorized, fast, and this is the idiom you'll use constantly
scores = np.array([0.2, 0.9, 0.4, 0.7])
normalized = (scores - scores.min()) / (scores.max() - scores.min())
```

The second habit is understanding **broadcasting** — NumPy's rule for applying operations between arrays of different (but compatible) shapes without writing explicit loops. This is exactly how you normalize a batch of embedding vectors:

```python
embeddings = np.random.rand(32, 384)          # 32 vectors, 384 dims each
norms = np.linalg.norm(embeddings, axis=1, keepdims=True)  # shape (32, 1)
unit_embeddings = embeddings / norms          # broadcasts (32,1) against (32,384)
```

For an agentic AI engineer, NumPy shows up most often at the *boundary* between systems: converting a list of floats from a JSON API response into an array for similarity math, computing cosine similarity between query and document embeddings, or batching inputs before handing them to a model.

## Pandas: wrangling data before it reaches a model or a prompt

Pandas' `DataFrame` is a labeled, tabular structure — think "a spreadsheet with a type system and a query API." In agent pipelines, Pandas typically sits between a raw data source (a CSV export, a SQL query result, a log file) and the point where data is either fed into a model or rendered into a prompt.

```python
import pandas as pd

df = pd.read_csv("support_tickets.csv")

# Clean and filter — the bread-and-butter of pipeline prep
df = df.dropna(subset=["ticket_text"])
df["ticket_text"] = df["ticket_text"].str.strip()
recent = df[df["created_at"] > "2026-01-01"]

# Group and aggregate — common before summarizing for an agent's context window
by_category = recent.groupby("category")["ticket_text"].count().sort_values(ascending=False)
```

A pattern worth internalizing: when you need to turn rows into text an LLM can read (e.g., "here are the last 5 tickets in this category"), use `DataFrame.itertuples()` or `to_dict("records")` rather than manual index-based loops — both are faster and less error-prone than `iterrows()`.

```python
records = recent.head(5).to_dict("records")
context_block = "\n".join(f"- [{r['category']}] {r['ticket_text']}" for r in records)
```

## PyTorch: loading models and running inference

PyTorch represents everything as a `torch.Tensor` — conceptually a NumPy array that can also live on a GPU and track gradients. As an agentic AI engineer, you will spend far more time on **inference** (running a trained model forward) than on training, so the pattern to master is: load weights, put the model in eval mode, disable gradient tracking, move data to the right device, run the forward pass.

```python
import torch
from transformers import AutoModel, AutoTokenizer

model_name = "sentence-transformers/all-MiniLM-L6-v2"
tokenizer = AutoTokenizer.from_pretrained(model_name)
model = AutoModel.from_pretrained(model_name)   # loads safetensors weights
model.eval()                                     # disables dropout, etc.

device = "cuda" if torch.cuda.is_available() else "cpu"
model.to(device)

texts = ["How do I reset my password?", "Refund policy for annual plans"]
inputs = tokenizer(texts, padding=True, truncation=True, return_tensors="pt").to(device)

with torch.no_grad():                            # no gradient tracking during inference
    outputs = model(**inputs)

# Mean-pool token embeddings into one vector per input, ignoring padding positions
mask = inputs["attention_mask"].unsqueeze(-1)              # (batch, seq_len, 1)
summed = (outputs.last_hidden_state * mask).sum(dim=1)      # zero out padded tokens first
embeddings = summed / mask.sum(dim=1).clamp(min=1e-9)        # then average over real tokens only
```

Three details matter more than any others in production inference code:

1. **`model.eval()`** — without it, layers like dropout and batch-norm behave as if you're still training, silently corrupting output quality.
2. **`torch.no_grad()`** (or `torch.inference_mode()`) — without it, PyTorch builds a computation graph for backpropagation you'll never use, wasting memory and time.
3. **Device placement** — both the model *and* the input tensors must be on the same device (`cpu`, `cuda`, or `mps` on Apple Silicon), or you'll get a runtime error.

::: danger
Never mean-pool `last_hidden_state` with a plain `.mean(dim=1)` on a padded batch. Padded positions still produce hidden states, and an unmasked mean folds them into the average — the shorter the text relative to the longest item in the batch, the more its embedding gets diluted by padding noise. Always multiply by `attention_mask` before summing, then divide by the mask's row sums, as shown above.
:::

For pure PyTorch checkpoints (not Hugging Face models), the equivalent load pattern is `model.load_state_dict(torch.load("weights.pt", weights_only=True))` followed by the same `eval()` / `no_grad()` discipline.

### Batched inference: why padding turns N calls into one

Calling a model once per input pays the same fixed costs — Python-to-C++ dispatch, CUDA kernel launch, memory allocation — every single time. Batching amortizes those costs across many inputs in a single forward pass, which is why every serving framework (vLLM, TorchServe, Triton, the Hugging Face `pipeline` API) batches by default rather than looping.

The mechanics: `tokenizer(texts, padding=True)` finds the longest sequence in the batch and pads every shorter one to match, so the whole batch can live in one rectangular tensor of shape `(batch_size, seq_len)`. The `attention_mask` returned alongside it records which positions are real tokens (`1`) versus padding (`0`) — the model attends over the mask internally, but *you* are responsible for applying it again during any pooling step you add on top, which is exactly the bug fixed above.

```mermaid
flowchart LR
    T1["'How do I reset my password?'"] --> TOK[Tokenizer<br/>padding=True, truncation=True]
    T2["'Refund policy'"] --> TOK
    T3["'...'"] --> TOK
    TOK --> IDS["input_ids: (batch, seq_len)<br/>padded to longest sequence"]
    TOK --> MASK["attention_mask: (batch, seq_len)<br/>1 = real token, 0 = padding"]
    IDS --> FWD[Single batched<br/>forward pass]
    MASK --> FWD
    FWD --> HID["last_hidden_state: (batch, seq_len, hidden_dim)"]
    HID --> POOL["Masked mean pool<br/>using attention_mask"]
    MASK --> POOL
    POOL --> EMB["embeddings: (batch, hidden_dim)<br/>one vector per input"]
```

Two things to tune once batching works: **batch size** trades throughput for memory — larger batches use the GPU more efficiently but risk out-of-memory errors, so production services usually cap it and queue overflow requests; and **bucketing** (grouping inputs of similar length before batching) reduces wasted compute on padding when your input lengths vary widely, which matters once you're batching hundreds of documents rather than a handful of chat turns.

## TensorFlow / Keras: the same job, a different API

TensorFlow's `tf.Tensor` plays the same role as PyTorch's `Tensor`. You'll encounter TensorFlow mostly through Keras, its high-level API, especially when integrating older production models or teams standardized on the TF ecosystem.

```python
import tensorflow as tf

# tf.constant is the TF equivalent of building a NumPy array / torch tensor
batch = tf.constant([[0.1, 0.2, 0.3], [0.4, 0.5, 0.6]])

# Loading a model saved with model.save("my_model.keras")
model = tf.keras.models.load_model("my_model.keras", compile=False)

predictions = model(batch, training=False)   # training=False = the eval()/no_grad() equivalent
```

`compile=False` skips reconstructing the optimizer and loss function, which you don't need for inference-only workloads — it loads faster and avoids errors from missing custom loss functions. `training=False` is Keras's way of telling dropout/batch-norm layers to behave in inference mode, the same concern `model.eval()` addresses in PyTorch.

## Scikit-Learn: the classical ML layer around your neural models

Scikit-Learn rarely competes with PyTorch or TensorFlow in an agentic system — it complements them. Typical roles: a lightweight classifier that routes an agent's next action, a clustering step run over embeddings produced by a transformer model, or a similarity/ranking computation over an embedding space. Its `Pipeline` abstraction lets you chain preprocessing and a model into one object you can `fit`, `predict`, and serialize as a single unit — critical for keeping agent pipelines testable and reproducible.

```python
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.linear_model import LogisticRegression

# A classifier that decides which tool an agent should call next,
# based on features derived upstream (e.g., embedding-similarity scores)
intent_pipeline = Pipeline([
    ("scale", StandardScaler()),
    ("classify", LogisticRegression(max_iter=1000)),
])

intent_pipeline.fit(X_train, y_train)
predicted_tool = intent_pipeline.predict(X_new)
```

A second common role is post-processing embeddings — the vectors coming out of a PyTorch/TensorFlow model — using Scikit-Learn's clustering or similarity utilities rather than reimplementing them:

```python
from sklearn.metrics.pairwise import cosine_similarity
from sklearn.cluster import KMeans

# embeddings: a NumPy array of shape (n_documents, embedding_dim), produced upstream by a model
similarity_matrix = cosine_similarity(query_embedding.reshape(1, -1), embeddings)
most_relevant_idx = similarity_matrix.argsort()[0][::-1][:5]

clusters = KMeans(n_clusters=8, n_init="auto").fit_predict(embeddings)
```

## Advanced: composing the libraries into one pipeline

In a real agentic system, these libraries rarely operate in isolation — they form a chain: raw data is wrangled with Pandas/NumPy, encoded into embeddings or predictions by a PyTorch or TensorFlow model, and routed or filtered by a Scikit-Learn component before the result becomes part of the agent's context or decision.

```mermaid
flowchart LR
    A[Raw data<br/>CSV / API / logs] -->|pandas.read_csv, dropna, groupby| B[Clean tabular data<br/>DataFrame]
    B -->|to_dict / to_numpy| C[NumPy arrays<br/>batched inputs]
    C -->|tokenizer + model.forward| D[PyTorch / TensorFlow model<br/>embeddings or logits]
    D -->|cosine_similarity, KMeans,<br/>LogisticRegression| E[Scikit-Learn<br/>classify / cluster / rank]
    E --> F[Agent decision layer<br/>tool routing, context selection]
```

Two performance habits separate reliable agentic pipelines from flaky ones: **batch, don't loop** — tokenize and run a batch through the model in one forward pass rather than calling it once per item, as covered above — and keep tensor dtypes and devices consistent, which is subtle enough to deserve its own walkthrough.

### Dtype and device pitfalls

Every tensor carries two properties that don't show up when you `print()` it casually but will break or silently degrade a pipeline if they drift: **dtype** (the numeric precision — `float32`, `float16`, `bfloat16`, `int64`, ...) and **device** (`cpu`, `cuda:0`, `mps`). Mismatches between the boundary where your data was produced and the boundary where a model consumes it are one of the most common sources of both hard crashes and silent slowdowns in production inference code.

```mermaid
flowchart TD
    A[NumPy array from JSON /<br/>Pandas column] --> B{dtype matches<br/>model's expected dtype?}
    B -->|"no (float64 vs float32)"| C[RuntimeError, or silent<br/>upcast that doubles memory<br/>and halves throughput]
    B -->|yes, cast explicitly| D{Tensor and model<br/>on same device?}
    D -->|no| E["RuntimeError:<br/>Expected all tensors on same device"]
    D -->|"yes (.to(device) on both)"| F[Correct, fast<br/>forward pass]
    C -.->|"fix: .astype(np.float32)<br/>or dtype=torch.float32"| D
```

Two concrete rules follow from this:

- **Cast explicitly at every pipeline boundary**, rather than relying on implicit conversion: `.astype(np.float32)` coming out of Pandas/NumPy, `.to(device)` on both the model and every input tensor. Don't assume the array you got from a JSON API response or a Pandas column already matches what the model expects — `json.loads` and Pandas both default to 64-bit floats, while most models are trained and served in 32-bit or lower.
- **Prefer `float16`/`bfloat16` for inference where the hardware supports it.** Halving the byte width roughly halves memory use and often speeds up inference on modern GPUs, at a precision cost that's usually negligible for embedding and classification tasks (it matters more for generative tasks with long autoregressive chains). Load with `AutoModel.from_pretrained(model_name, dtype=torch.float16)` and keep every downstream tensor in the same dtype — mixing `float16` activations with a `float32` input is the same class of bug as mixing CPU and GPU tensors.

::: warning
`json.loads` and `pd.read_csv` both hand you 64-bit floats by default. Feeding a `float64` NumPy array straight into a `float32` model doesn't always error — PyTorch will sometimes silently upcast the whole computation to `float64`, which quietly doubles memory use and halves throughput with no exception to warn you. Cast at the boundary, don't discover it in a profiler.
:::

### Where this pipeline sits behind an agent's tool call

None of this runs for its own sake — in an agentic system, the whole Pandas → NumPy → model → Scikit-Learn chain from the diagram above typically executes inside a single tool call the agent makes, and the agent only ever sees the structured result at the end, not the tensors in between.

```mermaid
sequenceDiagram
    participant Agent as LLM Agent
    participant Tool as Tool boundary (e.g. an MCP server)
    participant Pipe as ML pipeline (Pandas/NumPy, model, Scikit-Learn)

    Agent->>Tool: tool call, e.g. find_similar_tickets(text)
    Tool->>Pipe: clean input, batch, run inference
    Pipe->>Pipe: embed, cluster or classify, rank
    Pipe-->>Tool: structured result (ids, scores, labels)
    Tool-->>Agent: JSON result appended to context
    Agent->>Agent: reasons over the result,<br/>not the underlying tensors
```

This is why the pipeline's output shape matters as much as its accuracy: an agent can only act on what the tool returns, so post-processing (Scikit-Learn's job in this chain) should hand back small, structured, LLM-readable results — a ranked list with scores, a cluster label, a predicted category — rather than raw embeddings or logits the model has no use for.

## Sources & further reading

- [PyTorch documentation](https://docs.pytorch.org/docs/stable/index.html) — official API reference for tensors, `torch.no_grad`, and model loading.
- [PyTorch: Learn the Basics — Tensors tutorial](https://docs.pytorch.org/tutorials/beginner/basics/tensorqs_tutorial.html) — official walkthrough of tensor creation and operations.
- [Loading models — Hugging Face Transformers docs](https://huggingface.co/docs/transformers/en/models) — the standard way most engineers load pretrained PyTorch models today.
- [TensorFlow: Save and load models](https://www.tensorflow.org/tutorials/keras/save_and_load) — official tutorial covering `SavedModel`, `.keras`, and inference-only loading.
- [tf.keras.models.load_model API reference](https://www.tensorflow.org/api_docs/python/tf/keras/models/load_model) — parameter-level detail on `compile=False` and custom objects.
- [Scikit-Learn: Pipelines and composite estimators](https://scikit-learn.org/stable/modules/compose.html) — official guide to `Pipeline` and `make_pipeline`.
- [Scikit-Learn: Pairwise metrics (cosine similarity, etc.)](https://scikit-learn.org/stable/modules/metrics.html#cosine-similarity) — official reference for embedding post-processing utilities.
- [NumPy documentation](https://numpy.org/doc/stable/) — official reference, including the broadcasting guide.
- [Pandas documentation](https://pandas.pydata.org/docs/) — official user guide and API reference.
- [10 minutes to pandas](https://pandas.pydata.org/docs/user_guide/10min.html) — the official fast-start guide to `DataFrame` operations.

## Hands-on project idea

Build a small **support-ticket triage pipeline**: load a CSV of support tickets with Pandas, clean and filter it, generate sentence embeddings for each ticket using a pretrained PyTorch model (e.g., `sentence-transformers/all-MiniLM-L6-v2`), cluster the embeddings with Scikit-Learn's `KMeans` to discover ticket topics, then train a `LogisticRegression` classifier on a labeled subset to predict ticket priority. Wrap the whole thing as a function that takes a new ticket's text and returns `{cluster_topic, predicted_priority, top_3_similar_past_tickets}` — this is the same shape of pipeline you'd wire behind an MCP tool for a support-triage agent.
