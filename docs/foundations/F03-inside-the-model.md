---
description: "What an LLM actually computes: tokens and BPE, attention, the KV cache, sampling, quantization and LoRA, explained for engineers who build on models."
---

# Inside the Model: Tokens, Attention & Sampling

## Overview

Every other chapter and foundations doc in this handbook treats the model as a function: text goes in, text (or a tool call, or a JSON object) comes out. That's the right level of abstraction for building an agent, but it leaves a gap — you're told to manage the context window, use prompt caching, set temperature to 0 for deterministic output, and consider fine-tuning, without ever seeing what those levers actually move. This doc opens the box. The first half covers tokens: what a tokenizer does to your text before the model ever sees it, and why that breaks every naive assumption about length, cost, and portability across models. The second half covers the forward pass itself: what self-attention computes, why it gets expensive as sequences grow, the KV cache that makes generation tractable at all — and that prompt caching, covered in `docs/05`, is built directly on top of — how sampling turns a probability distribution into an actual next token, what quantization trades away, and how to decide between prompting, RAG, and fine-tuning for a given problem. None of this is optional trivia: every cost, latency, and quality tradeoff you'll reason about elsewhere in this handbook traces back to one of these mechanisms.

## What you'll be able to do after this doc

- Explain why token counts diverge from word/character counts, and get an exact count before sending a request instead of estimating
- Explain why the same text produces different token counts on different models — including different generations from the same vendor — and why a token budget doesn't transfer
- Explain what self-attention computes, in matrix terms, and why its cost grows roughly quadratically with sequence length
- Explain what the KV cache stores and why it's the mechanism that makes both incremental generation and prompt caching possible
- Choose sampling settings (temperature, top-p, top-k, greedy) deliberately, based on whether you need reproducibility or diversity
- Explain what int8/int4 quantization actually costs you, and when it's a reasonable lever to reach for
- Decide, for a given problem, whether prompting, RAG, or fine-tuning — with LoRA as the cheap middle option — is the right tool

## Half 1: Tokens

### Why not characters or whole words?

A model has to operate over a fixed, finite vocabulary — every possible input has to decompose into a sequence of items from that vocabulary. Two obvious choices both fail in practice:

- **Character-level** vocabularies are tiny, but sequences explode in length — a 500-word passage becomes thousands of characters — which is expensive for reasons the second half of this doc makes precise (attention cost grows with the *square* of sequence length). The model also has to relearn spelling and morphology from scratch instead of getting common words for free.
- **Word-level** vocabularies keep sequences short, but the vocabulary itself is unbounded — typos, product names, new coinages, and every inflected form of every word in every language mean you can never enumerate "all words" in advance. Anything outside the fixed vocabulary becomes an unrepresentable gap.

**Subword tokenization** is the middle ground every production LLM uses: common whole words get their own single token, while rare or unseen words decompose into smaller, more frequent pieces. The vocabulary stays a manageable size (tens of thousands of entries) and — because the smallest pieces are individual bytes — literally any input string is representable, so there's no "unknown token" failure case.

### Byte pair encoding, mechanically

Byte Pair Encoding (BPE) is the algorithm behind most production tokenizers (OpenAI's tiktoken family, Claude's tokenizer, and the SentencePiece-based tokenizers used by Llama and friends all implement this same idea, just trained on different corpora with different merge counts). The training procedure is genuinely simple:

1. Start with a base vocabulary of individual bytes or characters.
2. Count the frequency of every adjacent pair of symbols across a large training corpus.
3. Merge the single most frequent pair into one new symbol, and add it to the vocabulary.
4. Repeat until the vocabulary reaches a target size — commonly tens of thousands of merges for a production tokenizer.

```python
# A minimal BPE trainer, for intuition only — this is the mechanism real
# tokenizers use, just at production scale (tens of thousands of merges,
# trained on billions of tokens). Example words from the original BPE paper.
from collections import Counter

def get_pair_counts(corpus: list[list[str]]) -> Counter:
    counts = Counter()
    for word in corpus:
        for a, b in zip(word, word[1:]):
            counts[(a, b)] += 1
    return counts

def merge_pair(corpus: list[list[str]], pair: tuple[str, str]) -> list[list[str]]:
    merged = pair[0] + pair[1]
    new_corpus = []
    for word in corpus:
        new_word, i = [], 0
        while i < len(word):
            if i < len(word) - 1 and (word[i], word[i + 1]) == pair:
                new_word.append(merged)
                i += 2
            else:
                new_word.append(word[i])
                i += 1
        new_corpus.append(new_word)
    return new_corpus

corpus = [list("low"), list("lower"), list("lowest"), list("newest")]
for _ in range(5):
    pairs = get_pair_counts(corpus)
    best_pair = pairs.most_common(1)[0][0]
    corpus = merge_pair(corpus, best_pair)
    print(best_pair, "->", corpus)
```

Run this and you'll watch `("e", "s")` merge into `"es"`, then `("es", "t")` into `"est"`, and so on — the algorithm discovers "est" as a reusable unit purely from frequency, with no linguistic rules programmed in. That's the entire mechanism. A production tokenizer is this loop run for tens of thousands of iterations over a training corpus of real text, plus pretokenization rules (how to split on whitespace and punctuation before merging begins) that vary by vendor.

### Why a token is not a word

Because merges are frequency-driven, not linguistically driven, tokenization doesn't respect word or morpheme boundaries in any principled way. Common whole words ("the", "function") usually end up as one token; rarer words ("tokenization") split into pieces (`["token", "ization"]`); genuinely novel strings — a UUID, a typo, a string in an underrepresented language — fall all the way back to short byte-level fragments. Most BPE tokenizers also fold a leading space into the token itself, so `" the"` and `"the"` are different token IDs — which means reformatting or re-indenting text can change the token count even though the words are identical.

The practical consequence: **word count and character count are both unreliable proxies for token count.** The commonly quoted "~4 characters per token" heuristic holds roughly for average English prose, but it breaks down hard for source code (dense with symbols and short identifiers), non-English text — especially non-Latin scripts, where a tokenizer trained mostly on English-dominated web text can spend two to five times as many tokens per character — and any text with unusual formatting. "This prompt is 2,000 words, so it's about 2,500 tokens" is a guess with real error bars, and the error compounds exactly where it hurts most: near a hard context-window ceiling or a strict cost budget.

### Counting tokens before you spend

`docs/06` tells you to call the provider's token-counting endpoint or a local tokenizer before you send a request — this is what those two mechanisms actually are:

```python
# Mechanism 1: ask the provider to run its tokenizer server-side.
# No generation happens — you get back the exact count that will be billed,
# including tokens contributed by tool schemas, images, and formatting
# that you can't easily reproduce with a local estimate.
response = client.messages.count_tokens(
    model="claude-opus-5",
    system=SYSTEM_PROMPT,
    messages=conversation_history,
)
print(response.input_tokens)

# Mechanism 2: run the tokenizer yourself, locally, for zero-latency,
# zero-network counting — accurate only as long as your local tokenizer
# file matches the one the API is currently running.
import tiktoken
enc = tiktoken.encoding_for_model("gpt-5.1")
print(len(enc.encode(prompt_text)))
```

A provider-side counting endpoint like mechanism 1 above is typically free and rate-limited independently of the generation endpoint, since it does no inference — only the tokenizer pass — so it's cheap enough to call before every request. A local tokenizer library (mechanism 2) is the complementary option: free and offline, but only as accurate as your copy of the vocabulary file is current, which is why some providers pair it with a server-side counting fallback specifically for inputs — images, tool schemas — that a local tokenizer alone can't score reliably.

::: warning
Token counts don't transfer across model versions, even from the same vendor. Anthropic's Claude Opus 4.7 and later models, for example, ship a newer tokenizer that produces roughly 30% more tokens than earlier Claude generations for the same input text. A budget you computed against one model's tokenizer will silently undercount on a newer one — recount against the model you're actually about to call, don't reuse a number measured on a different one.
:::

This is also why comparing providers on "$ per 1K tokens" alone is misleading: two tokenizers trained on different corpora with different merge counts produce different token counts for the *same* input string, so a nominally cheaper per-token price can still cost more per request if that vendor's tokenizer is less efficient on your specific text.

## Half 2: Mechanism

### What self-attention computes

At each layer, every token position produces three vectors from its current representation: a **query** (what this position is looking for), a **key** (what this position offers to others), and a **value** (the content this position contributes if attended to). Attention scores every pair of positions by taking the dot product of one position's query against every position's key, scales it, and turns the result into a probability distribution over positions with a softmax; the output at each position is that distribution's weighted sum of every position's value vector. In matrix form, for a full sequence at once:

```python
import numpy as np

def self_attention(Q, K, V):
    # Q, K, V: (seq_len, d_k) — one query/key/value row per token
    d_k = Q.shape[-1]
    scores = Q @ K.T / np.sqrt(d_k)             # (seq_len, seq_len) — the quadratic term
    weights = np.exp(scores) / np.exp(scores).sum(axis=-1, keepdims=True)
    return weights @ V                           # back to (seq_len, d_k)
```

This is the scaled dot-product attention formula from the original Transformer paper — `Attention(Q, K, V) = softmax(QKᵀ / √d_k) V` — run in parallel across multiple "heads" with independently learned projections (so different heads can specialize in different kinds of relationships), then concatenated and projected back to the model's working dimension.

The `Q @ K.T` line is the part worth staring at: it produces a `(seq_len, seq_len)` matrix, because every position has to be scored against every other position. That means both the compute and the memory needed for one attention layer grow with the **square** of sequence length. The feedforward layers elsewhere in the model scale only linearly with sequence length, so for short-to-medium sequences the feedforward cost typically dominates — but as sequence length grows, the quadratic attention term eventually takes over. This is the underlying reason a 1M-token context window costs disproportionately more per output token than a 10K-token one, why quality on very long inputs degrades in ways short inputs don't ("lost in the middle" and similar effects), and why an entire subfield of attention variants (sparse, windowed, sliding-window) exists purely to tame this cost at extreme lengths.

### The KV cache: the bridge to prompt caching

Generation is autoregressive: producing token *N+1* requires attention over tokens *1..N*, which requires a key and value vector for every one of those positions, at every layer. The naive approach — recompute every key and value from scratch on every single generation step — wastes enormous work, because a token's key and value at a given layer only depend on that token's own input and everything *before* it (causal masking guarantees this), never on tokens generated later. Once computed, a past position's key and value never change.

```python
# Without a KV cache: every generation step reprocesses the whole prefix.
def generate_step_naive(all_tokens, model):
    K, V = model.compute_keys_and_values(all_tokens)   # O(n) work, every single step
    return model.attend_and_sample(all_tokens[-1], K, V)

# With a KV cache: past keys/values are computed once and reused.
def generate_step_cached(new_token, kv_cache, model):
    k_new, v_new = model.compute_keys_and_values([new_token])  # O(1) work
    kv_cache.append(k_new, v_new)                                # per layer
    return model.attend_and_sample(new_token, kv_cache.K, kv_cache.V)
```

The **KV cache** is exactly this: a store, per layer, of every past position's key and value vectors, computed once and reused on every subsequent step. Each generation step then only computes the query/key/value for the *new* token, attends that one new query against the full cached history, and appends its own key/value to the cache for the next step. This turns per-step work from "reprocess everything so far" into "process one new token," which is the difference between generation being tractable and not. The cost moves from repeated compute to standing memory — a long conversation with a large model can pin gigabytes of GPU memory in KV cache alone, which is why serving frameworks treat KV cache memory management as a first-class engineering problem: vLLM's PagedAttention, for instance, borrows virtual-memory-style paging to eliminate fragmentation in the cache and pack more concurrent requests into the same GPU memory.

This is the mechanism prompt caching (`docs/05` covers when and how to use it) is built on. When a cache "hit" lets a provider skip reprocessing a shared prefix, what's actually happening underneath is that the server already has that prefix's key and value vectors sitting in memory from an earlier request — so it skips the compute-heavy forward pass for those positions entirely and only runs new computation for whatever comes after the shared prefix. That's why a cache read costs roughly a tenth of a fresh input token: you're skipping the expensive part, not doing some cheap bookkeeping. And it's why changing *anything* inside a cached prefix invalidates everything after that point: the key and value at position *k* are a function of every token up to and including *k*, so altering token 5 of 500 invalidates the cached keys and values for positions 5 through 500, even though positions 1 through 4 are byte-for-byte identical.

```mermaid
flowchart TD
    A[Input text] --> B["Tokenizer (BPE merges)"]
    B --> C[Token IDs]
    C --> D["Transformer layers<br/>(self-attention over Q, K, V)"]
    D <--> KV[("KV cache<br/>keys and values per layer")]
    D --> E[Logits over vocabulary]
    E --> F["Sampling<br/>temperature / top-p / top-k"]
    F --> G[Next token]
    G -->|append to sequence,<br/>cache its K and V| C
    G -->|generation stops| H[Detokenizer]
    H --> I[Output text]
```

### Sampling: temperature, top-p, top-k, and greedy

The model's raw output at each step is a probability distribution over the entire vocabulary — a softmax over the final layer's logits. Which token actually gets picked from that distribution is a separate decision, made by a decoding strategy:

- **Greedy** always picks the single highest-probability token. It's the deterministic choice — same input, same output — but on open-ended generation it tends to produce noticeably bland, repetitive text, a failure mode documented in detail in the nucleus sampling paper cited below. In practice "greedy" also isn't perfectly bit-for-bit reproducible on production serving stacks, because dynamic batching can introduce tiny floating-point differences depending on what else is sharing the batch.
- **Temperature** rescales the logits before the softmax (divide by *T*). *T* < 1 sharpens the distribution toward the top candidates; *T* > 1 flattens it, making low-probability tokens more likely to get picked; *T* = 0 is the limiting case that's equivalent to greedy.
- **Top-k** restricts sampling to only the *k* highest-probability tokens, renormalizes, and samples from that fixed-size set. Simple, but a fixed *k* is the wrong size depending on context: when the model is very confident (only two or three tokens are reasonable continuations), a large *k* lets implausible tokens back in; when it's genuinely uncertain among a hundred tokens, a small *k* cuts off perfectly good options.
- **Top-p (nucleus sampling)** takes the smallest set of tokens whose cumulative probability exceeds *p* (commonly 0.9), renormalizes, and samples from that set — adapting the candidate pool size to the model's actual confidence at that specific step, which is exactly the fixed-size problem top-k has.

```python
import numpy as np

def sample_next_token(logits, temperature=1.0, top_p=None, top_k=None):
    if temperature == 0:
        return int(np.argmax(logits))          # greedy — deterministic

    scaled = logits / temperature
    probs = np.exp(scaled) / np.exp(scaled).sum()

    order = np.argsort(-probs)
    if top_k is not None:
        order = order[:top_k]
    if top_p is not None:
        cumulative = np.cumsum(probs[order])
        cutoff = np.searchsorted(cumulative, top_p) + 1
        order = order[:cutoff]

    candidates = order
    candidate_probs = probs[candidates] / probs[candidates].sum()
    return int(np.random.choice(candidates, p=candidate_probs))
```

**Practical guidance:** when you need reproducibility — eval harnesses, agents whose tool-call arguments must parse reliably — use temperature 0 (greedy). For open-ended conversational or creative generation, a moderate nonzero temperature combined with top-p is the standard default. For structured output and tool calls specifically, low temperature is usually right even outside of eval contexts, because you're optimizing for reliability, not variety.

### Quantization, practically

Model weights are typically trained and stored at 16-bit precision (bf16/fp16). **Quantization** stores and computes weights — sometimes activations too — at lower precision: int8 (8 bits) or int4 (4 bits) per value. The payoff is smaller memory footprint (more of the model fits in GPU memory, more requests fit in a batch) and often higher throughput, since less memory bandwidth is spent moving weights around.

What you pay for it is accuracy, though how much depends heavily on technique. Naive rounding to int8 degrades quality noticeably, because a small number of numerically large "outlier" values in the weight matrices dominate the error. Techniques like LLM.int8() (cited below) work around this by identifying those outlier dimensions and keeping just them at higher precision while quantizing everything else — which keeps int8 degradation small in practice. Int4 and below is a steeper trade: often fine for narrow, well-defined tasks, riskier for open-ended generation quality, and worth evaluating on your own task rather than assuming it's safe by default.

Quantization is a serving-time lever — a way to run an already-trained model more cheaply — largely orthogonal to the prompt/RAG/fine-tune decision below. A fine-tuned model can be quantized after training exactly like a base model can.

### Prompt vs. RAG vs. fine-tune

Three different levers change model behavior in different ways, at different costs, and answer different questions:

| Lever | Changes | Best when | Doesn't fix |
|---|---|---|---|
| Prompting / in-context | What the model is told for this one call | The needed knowledge or instruction fits comfortably in the context budget and doesn't need to persist beyond one call | A knowledge base too large to fit in context, or unreliable adherence at long prompt lengths |
| RAG | What facts the model has to work with | The knowledge base is larger than fits in context, changes over time, or needs per-answer citations | Style, tone, or behavior — RAG supplies facts, it doesn't change how the model reasons or responds |
| Fine-tuning | The model's weights, and therefore its default behavior | You need a persistent behavior/format/style shift you don't want to re-explain every call, or need higher reliability on a narrow skill than prompting achieves | Freshness — a fine-tune is a snapshot; it goes stale the same way parametric memory does |

**LoRA (Low-Rank Adaptation)** is the reason fine-tuning is no longer an all-or-nothing decision. Full fine-tuning updates every weight in the model, which means storing full optimizer state and a full-size checkpoint per fine-tune — expensive in compute and in storage. LoRA instead freezes the pretrained weights entirely and injects small trainable low-rank matrices alongside chosen layers (typically the attention projections). You train a tiny fraction of the total parameter count — often under 1% — so a LoRA checkpoint is megabytes, not tens of gigabytes, and multiple LoRA adapters can be swapped onto the same frozen base model at serving time.

The practical order to reach for these: start with prompting, because it has the fastest iteration loop and the lowest cost. Add RAG when you hit a knowledge-scale or freshness wall prompting can't solve. Reach for fine-tuning — LoRA first — only once prompting and RAG together can't hit the reliability, behavior, or cost bar you actually need, and expect to keep RAG in the loop for facts even after you do.

## Where this shows up in the handbook

- `docs/05-llm-application-development.md` — uses token counts for context budgeting and explains when/how to use prompt caching; this doc explains the tokenizer mechanics underneath the first and the KV cache mechanism underneath the second.
- `docs/06-api-design-for-ai-services.md` — instructs you to count tokens before spending; this doc explains the two mechanisms (provider endpoint, local tokenizer) for doing that.
- `docs/foundations/F04-embeddings-and-vector-indexes.md` — the read-path sibling doc; embeddings are produced by a related but distinct model architecture, and both docs assume the attention mechanism explained here.

## Sources & further reading

- [Attention Is All You Need](https://arxiv.org/abs/1706.03762) — the original Transformer paper; source of the scaled dot-product attention formula used above.
- [Neural Machine Translation of Rare Words with Subword Units](https://arxiv.org/abs/1508.07909) — the paper that introduced BPE for NLP tokenization, including the "low/lower/lowest/newest" example used above.
- [Efficient Memory Management for Large Language Model Serving with PagedAttention](https://arxiv.org/abs/2309.06180) — the vLLM paper; the clearest technical account of why KV cache memory management is hard and how paging solves it.
- [The Curious Case of Neural Text Degeneration](https://arxiv.org/abs/1904.09751) — introduces nucleus (top-p) sampling and documents why greedy/beam decoding degenerate on open-ended generation.
- [LoRA: Low-Rank Adaptation of Large Language Models](https://arxiv.org/abs/2106.09685) — the original LoRA paper.
- [LLM.int8(): 8-bit Matrix Multiplication for Transformers at Scale](https://arxiv.org/abs/2208.07339) — the outlier-aware int8 quantization technique referenced above.

## Hands-on project idea

Take a single sentence and run it through three different tokenizers you can access locally or via an API — for example `tiktoken` for a GPT model, Anthropic's `count_tokens` endpoint for a Claude model, and a Hugging Face `AutoTokenizer` for an open-weight Llama model — and compare the token counts and the actual token boundaries side by side. Then implement the `sample_next_token` function above from scratch (temperature, top-k, top-p, greedy) against a small fixed logits array, and verify by running it many times at a fixed temperature that the empirical sampling frequencies converge toward the softmax probabilities. Finally, pick one paragraph of dense source code and one paragraph of plain English prose of similar character length, tokenize both, and confirm for yourself how differently "characters per token" behaves between the two.
