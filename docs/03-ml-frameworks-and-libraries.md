# Core ML Frameworks and Libraries

## Overview

An agentic AI engineer rarely trains models from scratch. The day-to-day work is different: loading a pretrained model and running inference efficiently, wrangling messy input data into the tensors a model expects, post-processing model outputs (embeddings, logits, probabilities) into something an agent's decision logic can use, and gluing all of this into a reliable pipeline that an LLM-driven agent can call. Five libraries cover almost all of that surface area: **NumPy** and **Pandas** for numerical and tabular data wrangling, **PyTorch** and **TensorFlow** for loading and running neural network models (embeddings, classifiers, rerankers, vision encoders), and **Scikit-Learn** for the classical ML components that support an agent pipeline — a lightweight intent classifier, a clustering step over embeddings, or a similarity search. You do not need to be a research scientist to use these tools well; you need to know the 20% of each library's API that shows up constantly in production agent code, and know it well enough to debug it at 2am.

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

# Mean-pool token embeddings into one vector per input — a common embedding pattern
embeddings = outputs.last_hidden_state.mean(dim=1)
```

Three details matter more than any others in production inference code:

1. **`model.eval()`** — without it, layers like dropout and batch-norm behave as if you're still training, silently corrupting output quality.
2. **`torch.no_grad()`** (or `torch.inference_mode()`) — without it, PyTorch builds a computation graph for backpropagation you'll never use, wasting memory and time.
3. **Device placement** — both the model *and* the input tensors must be on the same device (`cpu`, `cuda`, or `mps` on Apple Silicon), or you'll get a runtime error.

For pure PyTorch checkpoints (not Hugging Face models), the equivalent load pattern is `model.load_state_dict(torch.load("weights.pt", weights_only=True))` followed by the same `eval()` / `no_grad()` discipline.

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

Two performance habits separate reliable agentic pipelines from flaky ones:

- **Batch, don't loop.** Calling a model once per item (one embedding call per document) is dramatically slower than tokenizing and running a batch through the model in one forward pass. Vectorize as far upstream (NumPy/Pandas) and as far into the model call (batched tensors) as you can.
- **Keep tensor dtypes and devices consistent.** A silent `float64` NumPy array flowing into a `float32` PyTorch model, or a CPU tensor meeting a GPU model, is one of the most common sources of subtle bugs and slowdowns in production inference code. Cast explicitly (`.astype(np.float32)`, `.to(device)`) at pipeline boundaries rather than relying on implicit conversion.

## Sources & further reading

- [PyTorch documentation](https://pytorch.org/docs/stable/index.html) — official API reference for tensors, `torch.no_grad`, and model loading.
- [PyTorch: Learn the Basics — Tensors tutorial](https://pytorch.org/tutorials/beginner/basics/tensorqs_tutorial.html) — official walkthrough of tensor creation and operations.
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
