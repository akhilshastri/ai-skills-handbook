---
description: "Python vs JavaScript and TypeScript for working developers: typing, concurrency, prototypes vs MRO, packaging, and the look-alikes that behave differently."
---

# Python vs JavaScript/TypeScript

## Overview

Agentic AI work is polyglot whether you planned for it or not. The model calls, the eval harness, and anything numerical are Python. The product the AI feature lives inside is very often TypeScript, and MCP has two equally official SDKs, so the same server can legitimately be written in either. That means you will read both, review both, and repeatedly make the call about which side of the wire a piece of logic belongs on. This doc is the comparison that makes those calls informed. It is not a tutorial in either language — it assumes you are fluent in one and can read the other. What it does is line up the places where the two languages *look* similar and behave differently, because that is where the expensive mistakes live: a developer carrying Python instincts into TypeScript writes correct-looking code with a subtly different failure mode, and vice versa. `F02` owns the TypeScript patterns specific to building an AI service; this doc owns the comparison.

## Prerequisites

Only if these are unfamiliar:

- [F01 — Python for AI Engineering](./F01-python-for-ai-engineering.md) — the Python side of the type-hints and async comparisons.
- [F02 — TypeScript for AI Services](./F02-typescript-for-ai-services.md) — the TypeScript side, and §8 here deliberately defers to its section 1.
- [F11 — Python Internals & Interview Scenarios](./F11-python-internals-and-interview-scenarios.md) — for §3 and §4, where the GIL and the MRO are the Python halves of the comparison.

## What you'll be able to do after this doc

- Explain why both languages need a *runtime* validation library at an API boundary, and why that is the same problem with two names.
- Predict how a blocking call fails in each language, and why the symptom differs even though the bug is identical.
- Choose between `asyncio`, threads, processes, worker threads, and child processes with the right mental model for each runtime.
- Read a prototype chain the way you read an MRO, and know when the difference actually matters.
- Avoid the equality, truthiness, numeric, and sorting traps that survive a code review because they look correct.
- Explain to a TypeScript team why Python environments are harder, without hand-waving.
- Translate an idiom between the two languages without writing Python-flavoured TypeScript.

---

## 1. The shape of the comparison

Both languages are dynamically typed, both bolted on a static type layer later, both have `async`/`await`, and both erase their types before anything runs. That last point is the one to hold onto, because it is the root of a surprising amount of what follows.

| | Python | TypeScript / JavaScript |
|---|---|---|
| Static types | Optional hints, PEP 484 onward | Optional annotations, compiled away |
| Enforced at runtime? | **No** | **No** |
| Runtime validation | Pydantic | Zod |
| Concurrency | GIL + `asyncio` loop; real threads exist | Single-threaded loop; worker threads for CPU |
| Object model | Classes, C3 MRO | Prototype chain, `class` as sugar |
| Package manifest | `pyproject.toml` | `package.json` |
| Toolchain here | `uv` | `bun` |

---

## 2. Type systems

### 2.1 Structural versus nominal

TypeScript is **structurally** typed: compatibility is decided by shape, not by name or declared inheritance. The handbook's own example is the clearest statement of it:

```typescript
interface Pet { name: string; }
class Dog { name: string; }

let pet: Pet;
pet = new Dog();   // OK — Dog's structure matches Pet's
```

In C# or Java this is an error, because `Dog` never declared that it implements `Pet`. TypeScript allows it because JavaScript is written with anonymous object literals everywhere, and a nominal system would reject most idiomatic JavaScript.

Python's type system is *mostly* nominal — `Dog` is not a `Pet` unless it inherits from it — with an explicit opt-in to structural typing through `Protocol`:

```python
from typing import Protocol

class Pet(Protocol):
    name: str

class Dog:                      # no inheritance from Pet
    def __init__(self) -> None:
        self.name = "Rex"

pet: Pet = Dog()                # type-checks, because Protocol is structural
```

`Protocol` is Python's answer to exactly the problem TypeScript solved by default, and it is under-used. In this stack its best application is test doubles: a `FakeModelClient` satisfies a `ModelClient` Protocol without importing or subclassing the real SDK.

### 2.2 Erasure, and why both languages need a validation library

Neither language checks its annotations at runtime. TypeScript compiles them away entirely; Python keeps hints in `__annotations__` but the interpreter never enforces them.

```python
def add(a: int, b: int) -> int:
    return a + b

add("x", "y")     # runs fine, returns "xy" — the hints changed nothing
```

So at any boundary where data arrives from outside — an HTTP request, a model's JSON response, a config file — the static type is a *claim*, not a guarantee. Both ecosystems converged on the same fix: declare the shape once in a library that exists at runtime, derive both the static type and the validator from it.

```mermaid
flowchart TD
    subgraph Py["Python"]
        P1["Pydantic BaseModel"] --> P2["Static type<br/>for the checker"]
        P1 --> P3["Runtime validator"]
        P1 --> P4["model_json_schema()"]
    end
    subgraph Ts["TypeScript"]
        T1["Zod schema"] --> T2["z.infer static type"]
        T1 --> T3["Runtime .parse()"]
        T1 --> T4["z.toJSONSchema()"]
    end
    P4 --> W["The SAME JSON Schema<br/>on the wire<br/>tool defs, MCP tools/list,<br/>structured output"]
    T4 --> W

    classDef py fill:#dbeafe,stroke:#2563eb,color:#0f2444
    classDef ts fill:#ede9fe,stroke:#7c3aed,color:#2a1a4d
    classDef wire fill:#d4f4dd,stroke:#2d7a4a,color:#0f2e1d
    class P1,P2,P3,P4 py
    class T1,T2,T3,T4 ts
    class W wire
```

This is the single most useful thing to notice about the two ecosystems: **Pydantic and Zod are the same idea**, and the artifact they produce — JSON Schema — is identical on the wire. An MCP server written in either language is indistinguishable to its client. F01 §1.3 and F02 §2.2 are the two halves of one picture.

---

## 3. Concurrency

### 3.1 Two different single-threaded stories

JavaScript's model is one event loop with **run-to-completion** semantics: each job finishes entirely before the next begins, which is why the MDN docs can guarantee that two `.then()` callbacks incrementing a shared counter print `1` then `2` rather than racing. The corresponding guarantee is that "JavaScript execution is never blocking" — but read the fine print, because that guarantee depends on the platform APIs being asynchronous. Call something synchronous and it evaporates.

Python has an event loop too, and it behaves the same way — plus real OS threads, plus the GIL constraining them (F11 §3).

The important consequence is that **the blocking-call bug is identical in both languages** and merely wears different clothes:

```python
async def handler():
    return requests.get(url).json()      # freezes the whole Python event loop
```

```typescript
const handler = async () => {
  const data = readFileSync("big.json");  // freezes the whole Node event loop
  return JSON.parse(data.toString());
};
```

Both compile. Both run. Both silently serialise a service that was supposed to be concurrent. `async` in front of a function is a promise about the function's *signature*, not about what is inside it — in either language.

### 3.2 When you need real parallelism

```mermaid
flowchart TD
    A["Work that must go faster"] --> B{"I/O-bound?"}
    B -- yes --> C["Python: asyncio<br/>Node: async I/O<br/>Same answer, both win"]
    B -- no --> D{"Which runtime?"}
    D -- Python --> E["Native ext releases GIL?<br/>threads work.<br/>Else: processes,<br/>subinterpreters,<br/>or free-threaded build"]
    D -- Node --> F["worker_threads<br/>CPU-intensive only.<br/>Share via SharedArrayBuffer,<br/>or transfer an ArrayBuffer"]

    classDef question fill:#fef3c7,stroke:#d97706,color:#3d2a05
    classDef shared fill:#d4f4dd,stroke:#2d7a4a,color:#0f2e1d
    classDef py fill:#dbeafe,stroke:#2563eb,color:#0f2444
    classDef node fill:#ede9fe,stroke:#7c3aed,color:#2a1a4d
    class A shared
    class B,D question
    class C shared
    class E py
    class F node
```

Node's own documentation is as blunt about `worker_threads` as F11 was about free threading: they "are useful for performing CPU-intensive JavaScript operations. They do not help much with I/O-intensive work." Data crosses either by structured-clone message passing (a copy), by transferring an `ArrayBuffer` (ownership moves, the original becomes unusable), or by genuinely sharing a `SharedArrayBuffer`.

The symmetry is close enough to be worth stating plainly: *both languages default to one thread running your code, both make I/O concurrency cheap, and both make CPU parallelism a deliberate, awkward opt-in.* Python's escape hatch is processes or the free-threaded build; Node's is worker threads. Neither is the thing you reach for in an AI service, because an AI service waits on sockets.

---

## 4. Object models

Python resolves attributes by walking a **linearised MRO** computed at class-creation time (F11 §2.3). JavaScript walks a **prototype chain** at lookup time — each object has an internal `[[Prototype]]` link, and lookup proceeds object → prototype → prototype's prototype → `null`.

```mermaid
flowchart LR
    subgraph PyMRO["Python — MRO, computed once by C3"]
        A1["instance"] --> A2["ToolClient"] --> A3["Retryable"] --> A4["Traced"] --> A5["Base"] --> A6["object"]
    end
    subgraph JsProto["JavaScript — prototype chain, walked live"]
        B1["box"] --> B2["Box.prototype"] --> B3["Object.prototype"] --> B4["null"]
    end

    classDef py fill:#dbeafe,stroke:#2563eb,color:#0f2444
    classDef js fill:#ede9fe,stroke:#7c3aed,color:#2a1a4d
    class A1,A2,A3,A4,A5,A6 py
    class B1,B2,B3,B4 js
```

Three differences that actually change code:

- **`class` in JavaScript is syntax sugar.** `Box.prototype` is still there and still mutable, and `extends` is equivalent to `Object.setPrototypeOf(Derived.prototype, Base.prototype)`. Python's `class` creates a genuine new type.
- **Multiple inheritance.** Python has it, with C3 resolving the diamond. JavaScript has a single prototype chain — mixins are done by copying properties, so there is no cooperative `super()` chain to rely on.
- **`self` versus `this`.** Python's `self` is an ordinary first parameter, bound when the method is fetched from the instance. JavaScript's `this` is determined by *how the function is called*, which is why extracting a method loses it and why arrow functions (which capture `this` lexically) became the default in class bodies.

```typescript
class Agent {
  name = "researcher";
  run() { return this.name; }              // `this` depends on the call site
  runSafe = () => this.name;               // arrow: `this` captured lexically
}
const { run, runSafe } = new Agent();
// run();      // TypeError — `this` is undefined
runSafe();     // "researcher"
```

There is no Python equivalent of that bug, and it is one of the most common ways a Python developer's first TypeScript class breaks.

---

## 5. The gotcha table

Each row is something that looks the same in both languages and is not.

| Topic | Python | JavaScript / TypeScript |
|---|---|---|
| Identity vs equality | `is` compares identity, `==` calls `__eq__` | `===` compares value without coercion, `==` coerces — prefer `===` |
| `NaN` | `float("nan") != float("nan")` | `NaN !== NaN`; use `Object.is(NaN, NaN)` or `[].includes(NaN)` |
| Signed zero | `0.0 == -0.0` is `True` | `+0 === -0` is `true`, but `Object.is(+0, -0)` is `false` |
| Null-ish | One `None` | **Two**: `null` and `undefined`. `null == undefined` is `true`, `null === undefined` is `false` |
| Integers | Arbitrary precision by default | All numbers are IEEE-754 doubles; exact only to 2^53−1. `BigInt` for more |
| Integer division | `7 // 2 == 3`, `-7 // 2 == -4` (floors) | `Math.trunc(-7 / 2) === -3` (truncates toward zero) |
| Default sort | `sorted([10, 9, 1])` → `[1, 9, 10]` | `[10, 9, 1].sort()` → `[1, 10, 9]` — **compares as strings** unless given a comparator |
| Truthiness | `0`, `""`, `[]`, `{}`, `None` are falsy | `0`, `""`, `null`, `undefined`, `NaN` are falsy — **`[]` and `{}` are truthy** |
| Shallow copy | `list(x)`, `dict(x)`, `copy.deepcopy` | `[...x]`, `{...x}`, `structuredClone(x)` |
| Dict key order | Insertion-ordered since 3.7 | Object keys: integer-like keys first, then insertion order. Use `Map` for real ordering |
| Scoping | Function-scoped; `nonlocal`/`global` to rebind | `let`/`const` block-scoped; `var` function-scoped and hoisted |
| String formatting | f-strings | Template literals |

The two that cost the most real time are **empty collections being truthy in JavaScript** — `if (results)` is true for `[]`, so a Python developer's emptiness check silently always passes — and **the default sort comparing as strings**, which produces plausible-looking wrong orderings that survive review.

---

## 6. Packaging and environments

```toml
# pyproject.toml
[project]
name = "agent-service"
version = "0.1.0"
requires-python = ">=3.12"
dependencies = ["httpx", "pydantic>=2"]

[project.optional-dependencies]
dev = ["pytest", "ruff"]
```

```json
{
  "name": "agent-service",
  "dependencies": { "zod": "^4.0.0" },
  "devDependencies": { "typescript": "^5.9.0" }
}
```

The manifests are near-equivalent: `[project].dependencies` maps to `dependencies`, `[project.optional-dependencies]` to `devDependencies` and friends, and both `uv.lock` and `bun.lock` pin the resolved graph.

Where they genuinely diverge is **why Python environments are harder**, and it is worth being able to explain this without hand-waving:

- **One global interpreter, many projects.** Node resolves packages from a per-project `node_modules` by walking up the directory tree. Python imports from a single `sys.path` tied to whichever interpreter is running, so isolation needs a separate virtual environment per project, and "which Python am I using?" is a real recurring question.
- **Native extensions.** NumPy, PyTorch, and `pyarrow` ship compiled C, C++, Fortran, and CUDA code. A wheel must match your OS, architecture, Python version, and sometimes CUDA version. This is why a Python install can fail on one machine and succeed on another, and why images get large (`F07`).
- **One version of a package per environment.** npm can install two versions of a transitive dependency side by side; Python cannot. A genuine version conflict between two libraries is unresolvable rather than merely untidy.

`uv` fixes the speed and much of the ergonomics (F01 §5), but it cannot repeal the last two — they are properties of the packaging model, not the tool.

---

## 7. Errors, iteration, and modules

**Errors.** Python has typed exception classes and `except SomeError`. JavaScript can `throw` any value, so a `catch` binding is `unknown` in strict TypeScript and must be narrowed before use. Python's `finally` and JavaScript's `finally` behave the same; Python's `else` on a `try` has no JavaScript equivalent.

```typescript
try {
  await callModel(prompt);
} catch (err: unknown) {
  if (err instanceof ModelTimeoutError) { /* narrow before you touch it */ }
  throw err;
}
```

**Iteration.** The protocols line up almost exactly, which makes streaming code translate cleanly:

| | Python | JS/TS |
|---|---|---|
| Sync iteration | `__iter__` / `__next__` | `Symbol.iterator` |
| Async iteration | `__aiter__` / `__anext__`, `async for` | `Symbol.asyncIterator`, `for await...of` |
| Generator | `def` with `yield` | `function*` with `yield` |
| Async generator | `async def` with `yield` | `async function*` |

This is why F01 §4.1 and F02 §4 describe the same streaming pattern in two syntaxes — a token stream is an async iterator in both worlds.

**Modules.** Python's `import` executes the module once and caches it in `sys.modules`; the module object is mutable, which is what makes `monkeypatch` work. ES modules have live read-only bindings — you cannot reassign an import, which is why JavaScript test doubles use dependency injection or a module mocker rather than patching. Circular imports fail differently too: Python often raises at import time with a partially-initialised module, while ESM hoists declarations and usually fails later at first use.

---

## 8. Idiom translation

| Intent | Python | TypeScript |
|---|---|---|
| Transform a list | `[f(x) for x in xs]` | `xs.map(f)` |
| Filter | `[x for x in xs if p(x)]` | `xs.filter(p)` |
| Dict from pairs | `dict(pairs)` | `Object.fromEntries(pairs)` |
| Data holder | `@dataclass` / `BaseModel` | `interface` / Zod schema |
| Tagged variants | `Literal` + `match` | Discriminated union + `switch` |
| Optional chaining | `x.y if x else None` | `x?.y` |
| Default if null-ish | `x if x is not None else d` | `x ?? d` |
| Run concurrently | `asyncio.gather(*tasks)` | `Promise.all(tasks)` |
| First to finish | `asyncio.wait(..., FIRST_COMPLETED)` | `Promise.race(tasks)` |
| Bound concurrency | `asyncio.Semaphore(n)` | A pool library — no built-in |
| Structural interface | `Protocol` | `interface` (structural by default) |
| Sleep | `await asyncio.sleep(1)` | `await new Promise(r => setTimeout(r, 1000))` |

Note the two asymmetries. Python has no `?.` on an arbitrary expression, so the null-check stays explicit. TypeScript has no built-in semaphore, so bounded fan-out — which F01 §3.3 treats as routine — needs a library or a hand-rolled queue.

---

## 9. Which language for which job

`F02` section 1 already answers this and this doc will not restate it. The short form: Python for anything numerical or model-adjacent, TypeScript for the request/response and orchestration layer, MCP servers either way. What this doc adds is the *reason* the split is stable — it is not about language quality. It is that PyTorch, scikit-learn, and the NumPy/Pandas eval tooling have no TypeScript equivalent and are not going to grow one, because the scientific computing stack is thirty years of compiled Fortran and C with Python bindings on top.

The corollary worth internalising: **a network hop is cheaper than a rewrite.** When a TypeScript product needs an embedding pipeline, the answer is a Python service behind an HTTP boundary, not a TypeScript reimplementation of something that already works.

---

## Where this shows up in the handbook

- `docs/04-model-context-protocol-mcp.md` — that chapter's Python and TypeScript MCP servers are the same protocol from two runtimes; §2.2 explains why their `tools/list` output is identical.
- `docs/06-api-design-for-ai-services.md` — §3.1's blocking-call comparison decides whether a streaming endpoint actually streams, in either language.
- `docs/foundations/F01-python-for-ai-engineering.md` and `docs/foundations/F02-typescript-for-ai-services.md` — the two single-language docs this one sits between.
- `docs/foundations/F11-python-internals-and-interview-scenarios.md` — §3 and §4 here are the cross-language framing of that doc's GIL and MRO sections.

## Sources & further reading

- [Type Compatibility — TypeScript Handbook](https://www.typescriptlang.org/docs/handbook/type-compatibility.html) — the official statement of TypeScript's structural type system and its contrast with nominal languages, referenced in §2.1.
- [Equality comparisons and sameness — MDN](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Equality_comparisons_and_sameness) — `==`, `===`, `Object.is`, `SameValueZero`, and the `NaN` and signed-zero cases in §5.
- [JavaScript execution model — MDN](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Execution_model) — the call stack, job queue, run-to-completion semantics, and the conditional "never blocking" guarantee, referenced in §3.1.
- [Inheritance and the prototype chain — MDN](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Inheritance_and_the_prototype_chain) — `[[Prototype]]`, property lookup, and `class` as sugar over prototypes, referenced in §4.
- [Worker threads — Node.js documentation](https://nodejs.org/api/worker_threads.html) — the official guidance that workers suit CPU-intensive rather than I/O work, and the `SharedArrayBuffer` / transfer / structured-clone options in §3.2.
- [Writing your `pyproject.toml` — Python Packaging User Guide](https://packaging.python.org/en/latest/guides/writing-pyproject-toml/) — the `[build-system]` and `[project]` tables, `dependencies`, and `optional-dependencies` used in §6.

## Hands-on project idea

Build the same MCP server twice — once in Python with Pydantic, once in TypeScript with Zod — exposing two identical tools, then prove the claim in §2.2 rather than trusting it. Capture the raw `tools/list` JSON from each with the MCP Inspector, sort the keys, and diff them. They should be equivalent; anywhere they are not is a real difference in how the two schema libraries render a constraint, and finding one teaches you more than the matching parts.

Then write a small cross-language gotcha suite: for every row in §5's table, write the Python assertion and the TypeScript assertion side by side and make both pass. Sorting `[10, 9, 1]`, checking `if (results)` against an empty array, comparing `NaN`, dividing `-7` by `2`. It takes half an hour and permanently inoculates you against the whole table.

Finish by breaking §3.1 deliberately in both: add one synchronous blocking call inside an async handler in each server, fire twenty concurrent requests, and record the wall-clock time before and after. Seeing the identical failure in two languages is what makes it stick as a *concept* rather than a Python fact or a Node fact.
