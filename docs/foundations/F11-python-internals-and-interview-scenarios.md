---
description: "What CPython does under your code: the object model, descriptors, MRO, the GIL and free threading, garbage collection, plus Python interview drills."
---

# Python Internals & Interview Scenarios

## Overview

F01 taught you the Python this stack *uses* — type hints as a runtime contract, decorators as a registration API, `asyncio` as the concurrency model. This doc is the layer underneath: what CPython is actually doing when that code runs. It matters for two reasons. The first is debugging. When an agent's tool registry silently returns the wrong function, when a long-running worker's memory climbs and never comes back down, when `asyncio.gather` produces less parallelism than you expected, the explanation is always somewhere in this document. The second is that this is what a serious technical interview for an agentic-AI role probes. Nobody is going to ask you to reverse a linked list; they are going to ask why your batch inference job leaks memory, or whether the GIL means threads are pointless, and the answer to both is an internals answer. Every item here is something an experienced developer plausibly gets wrong — there is no `for` loop tutorial in this doc.

## Prerequisites

Only if these are unfamiliar:

- [F01 — Python for AI Engineering](./F01-python-for-ai-engineering.md) — this doc assumes you already write decorators, `async def` functions, and Pydantic models comfortably. It revisits those topics strictly from the runtime-mechanism angle.

## What you'll be able to do after this doc

- Explain why a mutable default argument, a late-bound closure, and an `lru_cache` on a method are all the same bug wearing different clothes: something living longer than you assumed.
- Trace an attribute lookup through the data-descriptor → instance `__dict__` → non-data-descriptor → class chain, and explain what `@property` actually is.
- Read a class hierarchy's `__mro__` and predict which method wins, including when Python refuses to build the MRO at all.
- Say precisely what the GIL does and does not serialize, decide between threads, processes, subinterpreters, and the free-threaded build for a given workload, and quote the real numbers.
- Diagnose a growing-memory worker: distinguish a reference leak from a reference cycle from fragmentation, and use `tracemalloc` to find it.
- Choose the data structure and the caching idiom that actually change the complexity of a hot path, rather than the ones that feel fast.
- Answer the internals questions an agentic-AI interview asks, with the mechanism rather than the folklore.

---

## 1. Names, objects, and lifetime

### 1.1 Assignment binds names, it does not copy values

Every Python variable is a name bound to an object. Assignment rebinds the name; it never copies the object. This single sentence explains a whole family of bugs, and the fastest way to internalise it is to notice that Python's own `id()` agrees with you only when you expect the wrong thing.

```python
>>> a = [1, 2, 3]
>>> b = a
>>> b.append(4)
>>> a
[1, 2, 3, 4]
```

Nothing was copied, so there is only one list and two names for it. The equivalent trap at function boundaries is the mutable default argument, and it is the single most-asked Python-internals interview question for a reason: it tests whether you know *when* a default value is constructed.

```python
def add_tool(name: str, registry: dict = {}) -> dict:   # constructed ONCE, at def time
    registry[name] = True
    return registry
```

```python
>>> add_tool("search")
{'search': True}
>>> add_tool("weather")          # the same dict, still holding the previous call's data
{'search': True, 'weather': True}
```

The default object is created once, when the `def` statement executes, and is then reused by every call. The timeline is the whole explanation:

```mermaid
flowchart LR
    subgraph DefTime["Once, at def time"]
        D1["def add_tool(registry={})"] --> D2["ONE dict object<br/>created and stored on<br/>the function object"]
    end
    subgraph CallTime["Every call, forever after"]
        C1["add_tool('search')"] --> D2
        C2["add_tool('weather')"] --> D2
        C3["add_tool('calc')"] --> D2
    end
    D2 --> R["Shared mutable state<br/>leaking across requests"]

    classDef defNode fill:#dbeafe,stroke:#2563eb,color:#0f2444
    classDef callNode fill:#e5e7eb,stroke:#6b7280,color:#1f2937
    classDef trap fill:#fde2e2,stroke:#c0392b,color:#3d1210
    class D1 defNode
    class C1,C2,C3 callNode
    class D2,R trap
```

In an agent codebase this shows up as a tool registry, a message history, or a cache that mysteriously carries state between unrelated requests — and because it usually only bites under load or across test runs, it is nasty to reproduce. The fix is the standard sentinel:

```python
def add_tool(name: str, registry: dict | None = None) -> dict:
    registry = {} if registry is None else registry
    registry[name] = True
    return registry
```

### 1.2 `is` versus `==`, and why the REPL lies to you

`==` asks whether two objects are equal; `is` asks whether they are the same object. The confusion comes from CPython's interning optimisations, which make `is` *appear* to work for small integers and short strings.

```python
>>> a, b = 256, 256
>>> a is b
True
>>> a, b = 257, 257
>>> a is b
False
```

CPython preallocates the integers from `-5` to `256`, so every reference to `256` is the same object. `257` gets a fresh object each time. This is an implementation detail, not a language guarantee, and it varies with how the code is compiled — the same two lines inside a single function body may be constant-folded into one object and print `True`. The rule that survives: use `is` only for singletons (`None`, `True`, `False`, and sentinels you created), and `==` for everything else.

::: warning
This matters in real agent code when you compare a model's structured output against an expected value. `response.finish_reason is "stop"` may pass in development and fail in production for no visible reason, because whether two equal strings are the same object depends on where they came from — a literal in your source is interned, a string parsed out of a JSON response is not.
:::

### 1.3 Scope and the late-binding closure

Python resolves names by the LEGB rule — Local, Enclosing, Global, Built-in — and it does that resolution **when the code runs**, not when it is written. Closures therefore capture a *variable*, not the variable's value at capture time.

```python
>>> handlers = []
>>> for name in ["search", "weather", "calc"]:
...     handlers.append(lambda: f"handling {name}")
>>> [h() for h in handlers]
['handling calc', 'handling calc', 'handling calc']
```

All three lambdas reference the same `name` binding, which by the time they are called holds the loop's final value. The idiomatic fix is a default argument, which *is* evaluated eagerly at definition time — the same mechanism that caused the bug in section 1.1 becomes the cure here:

```python
>>> handlers = [lambda n=name: f"handling {n}" for name in ["search", "weather", "calc"]]
>>> [h() for h in handlers]
['handling search', 'handling weather', 'handling calc']
```

This is not a toy problem in this stack. Building a list of tool callbacks, per-agent partial functions, or retry wrappers in a loop is exactly how it appears, and the symptom is every agent in a fan-out calling the same tool.

::: tip
`functools.partial(fn, name)` binds eagerly and states the intent more clearly than a throwaway default argument. Reach for it when the closure is a real callback rather than a one-liner.
:::

---

## 2. Attribute lookup

### 2.1 The descriptor protocol is the mechanism under `@property`

An object that defines `__get__`, `__set__`, or `__delete__` is a **descriptor**, and descriptors are how Python implements `@property`, `@classmethod`, `@staticmethod`, and — the one that surprises people — ordinary methods. A plain function is a non-data descriptor whose `__get__` returns a bound method; that is the entire mechanism by which `self` gets passed.

The distinction that decides behaviour is **data** versus **non-data**:

- A **data descriptor** defines `__set__` and/or `__delete__`. It wins over the instance `__dict__`.
- A **non-data descriptor** defines only `__get__`. The instance `__dict__` wins over it.

That precedence is the whole reason you can shadow a method on an instance but cannot shadow a `@property`:

```python
class Agent:
    @property
    def model(self) -> str:
        return "claude-opus-5"

    def run(self) -> str:
        return "running"
```

```python
>>> a = Agent()
>>> a.run = lambda: "patched"       # non-data descriptor: instance dict wins
>>> a.run()
'patched'
>>> a.model = "gpt-4"               # data descriptor: property wins, and refuses
AttributeError: property 'model' of 'Agent' object has no setter
```

The full lookup order that `object.__getattribute__` implements:

```mermaid
flowchart TD
    A["obj.attr"] --> B{"Data descriptor<br/>on type(obj)?<br/>defines __set__"}
    B -- yes --> C["Call its __get__<br/>@property lands here"]
    B -- no --> D{"Key in obj.__dict__?"}
    D -- yes --> E["Return the instance value<br/>monkeypatching lands here"]
    D -- no --> F{"Non-data descriptor?<br/>only __get__"}
    F -- yes --> G["Call its __get__<br/>plain methods land here"]
    F -- no --> H{"Plain class attribute?"}
    H -- yes --> I["Return the class value"]
    H -- no --> J["__getattr__ if defined,<br/>else AttributeError"]

    classDef question fill:#fef3c7,stroke:#d97706,color:#3d2a05
    classDef winner fill:#d4f4dd,stroke:#2d7a4a,color:#0f2e1d
    classDef neutral fill:#dbeafe,stroke:#2563eb,color:#0f2444
    classDef fail fill:#fde2e2,stroke:#c0392b,color:#3d1210
    class A neutral
    class B,D,F,H question
    class C,E,G winner
    class I neutral
    class J fail
```

Read the diagram top to bottom: the first box that answers "yes" wins, and everything below it never runs. That ordering *is* the precedence rule.

Two consequences worth carrying: monkeypatching an instance method in a test works precisely because methods are non-data descriptors, and writing `__getattr__` (called only on failure) rather than `__getattribute__` (called on *every* access) is almost always what you want, because overriding the latter disables the machinery in the diagram above.

### 2.2 `__slots__` and what it actually saves

By default every instance carries a `__dict__`, which is why you can attach arbitrary attributes to it. `__slots__` replaces that dictionary with a fixed array of descriptors — one per declared name.

```python
class Span:
    __slots__ = ("trace_id", "name", "start_ns")

    def __init__(self, trace_id: str, name: str, start_ns: int) -> None:
        self.trace_id = trace_id
        self.name = name
        self.start_ns = start_ns
```

```python
>>> s = Span("abc", "tool.search", 1_000)
>>> s.duration_ns = 42
AttributeError: 'Span' object has no attribute 'duration_ns'
```

You get meaningfully lower memory per instance and slightly faster attribute access, and you lose dynamic attributes. The trade is worth it exactly when you allocate a great many small, uniform objects — trace spans, retrieved chunks, token records — and worthless for the handful of long-lived service objects most code is made of. Two gotchas: a subclass that omits `__slots__` silently regains a `__dict__` and gives back the saving, and slotted classes cannot be weak-referenced unless you add `__weakref__` to the slots tuple.

The modern shorthand is `@dataclass(slots=True)`, which generates the slots tuple for you and is what you should reach for rather than hand-writing both.

### 2.3 MRO and C3 linearization

With multiple inheritance, Python computes a single **method resolution order** using the C3 linearization, and `super()` walks that order rather than jumping to a parent.

```python
class Base: ...
class Retryable(Base): ...
class Traced(Base): ...
class ToolClient(Retryable, Traced): ...
```

```python
>>> [c.__name__ for c in ToolClient.__mro__]
['ToolClient', 'Retryable', 'Traced', 'Base', 'object']
```

C3 guarantees that a class always precedes its parents, and that the order you listed base classes in is preserved. When those two constraints cannot both be satisfied, Python does not guess — it refuses to create the class:

```python
>>> class A: ...
>>> class B(A): ...
>>> class Broken(A, B): ...
TypeError: Cannot create a consistent method resolution order (MRO) for bases A, B
```

The practical reading of `super()`: it means "the next class in *this instance's* MRO", not "my parent". In a cooperative mixin chain — a retry mixin, a tracing mixin, a caching mixin, all wrapping the same `call()` — each `super().call()` hands off to the next link, and the composition only works if every mixin calls `super()`. One mixin that forgets silently truncates the chain, and the tracing you thought you had stops happening.

---

## 3. The GIL, and what actually runs in parallel

### 3.1 What the GIL protects

The Global Interpreter Lock is a single mutex that guards CPython's interpreter state, most importantly the reference counts on every object. Only one thread may execute Python bytecode at a time. The consequences are narrower than the folklore suggests:

- **CPU-bound pure-Python work does not parallelize across threads.** Two threads spinning on a tokenizer loop take about as long as one doing both.
- **I/O releases the lock.** A thread blocked on a socket, a file, or a subprocess has released the GIL, so other threads run. This is why threads have always been fine for I/O concurrency, and why `asyncio.to_thread` is a legitimate fix for a blocking SDK call (F01, section 3.4).
- **Well-written native extensions release it too.** NumPy, PyTorch, and friends drop the GIL around their C and CUDA kernels, which is why a matrix multiply genuinely uses many cores from a single Python thread.

The last point is the one that matters most for this stack and the one most often missed in interviews. The GIL is rarely the bottleneck in an AI service, because an AI service spends its time either waiting on a model provider's socket or inside native code that released the lock on the way in.

Three threads, three different workloads, one lock — the shading is the whole argument:

```mermaid
flowchart TD
    subgraph Serialized["Serialized by the GIL"]
        T1["Thread A<br/>pure-Python loop"] --> L1["Holds the GIL"]
        T2["Thread B<br/>pure-Python loop"] --> L2["WAITS for the GIL"]
    end
    subgraph Parallel["Runs in parallel — GIL released"]
        T3["Thread C<br/>await socket read"] --> R1["Releases GIL<br/>while blocked on I/O"]
        T4["Thread D<br/>torch.matmul"] --> R2["Releases GIL<br/>inside the C kernel"]
    end

    classDef blocked fill:#fde2e2,stroke:#c0392b,color:#3d1210
    classDef running fill:#d4f4dd,stroke:#2d7a4a,color:#0f2e1d
    classDef thread fill:#dbeafe,stroke:#2563eb,color:#0f2444
    class T1,T2,T3,T4 thread
    class L1 running
    class L2 blocked
    class R1,R2 running
```

### 3.2 Free-threading: the GIL is now optional

Python 3.13 shipped an experimental build with no GIL. Python 3.14 promoted it to **officially supported** status under [PEP 779](https://peps.python.org/pep-0779/) — though "supported" does not mean "default". The free-threaded interpreter is a separate build, invoked as `python3.14t`; the ordinary `python3.14` still has the GIL.

```bash
python3.14t -VV                # output contains "free-threading build"
python3.14t -c "import sys; print(sys._is_gil_enabled())"
```

The reliable programmatic check is `sysconfig.get_config_var("Py_GIL_DISABLED")`, which returns `1` on a build that supports free threading. Note that the GIL can still be switched back on at runtime by the `PYTHON_GIL` environment variable or `-X gil`, and CPython will re-enable it automatically — with a warning — if you import a C extension that has not declared free-threading support.

The costs are real and documented: single-threaded overhead runs at roughly 1% on macOS aarch64 and around 8% on x86-64 Linux, and memory use is significantly higher because of immortal interned strings, larger object headers, and deferred reference counting. PEP 779's acceptance criteria capped the targets at 15% slower and 20% more memory. There are also sharp edges to know about — iterators are not thread-safe across threads and may yield duplicate or missing elements, and reading `frame.f_locals` from another thread can crash the interpreter.

::: warning
Do not reach for the free-threaded build to speed up an agent service. It pays off for genuinely CPU-bound, parallelizable, pure-Python work, which is not what an agent service does. If your profile shows the time going to socket waits and native inference kernels, free threading buys you a slower interpreter and a larger memory footprint in exchange for parallelism you were already getting.
:::

### 3.3 Choosing a concurrency model

Python 3.14 also landed [PEP 734](https://peps.python.org/pep-0734/), which brings subinterpreters into the standard library as the `interpreters` module, along with `concurrent.futures.InterpreterPoolExecutor`. Each subinterpreter has its own isolated state and its own GIL, giving parallelism without the process-spawn cost — at the price of not sharing objects, so data crosses between them through an `interpreters.Queue`.

| Workload | Use | Why |
|---|---|---|
| Model API calls, HTTP, database, file I/O | `asyncio` | Thousands of concurrent waits on one thread, no lock contention (F01 §3) |
| One blocking SDK call inside async code | `asyncio.to_thread` | The blocking call releases the GIL while it waits |
| NumPy / PyTorch / native inference | Threads are fine | The extension releases the GIL inside its kernels |
| CPU-bound pure Python, isolated tasks | `ProcessPoolExecutor` | Separate processes, separate GILs; pay pickling and startup cost |
| CPU-bound pure Python, many small tasks | `InterpreterPoolExecutor` (3.14+) | Isolation without process-spawn overhead |
| CPU-bound pure Python, needs shared memory | Free-threaded build | The only option with true shared-memory parallelism |

```mermaid
flowchart TD
    A["Profile first:<br/>where does the time go?"] --> B{"Waiting on I/O?"}
    B -- yes --> C["asyncio<br/>to_thread for blocking SDKs"]
    B -- no --> D{"Inside NumPy / PyTorch<br/>native code?"}
    D -- yes --> E["Threads — the GIL is<br/>already released"]
    D -- no --> F{"Pure-Python CPU work.<br/>Need shared memory?"}
    F -- no --> G["ProcessPoolExecutor or<br/>InterpreterPoolExecutor"]
    F -- yes --> H["Free-threaded build<br/>measure the 1-8% tax first"]

    classDef start fill:#dbeafe,stroke:#2563eb,color:#0f2444
    classDef question fill:#fef3c7,stroke:#d97706,color:#3d2a05
    classDef common fill:#d4f4dd,stroke:#2d7a4a,color:#0f2e1d
    classDef rare fill:#ede9fe,stroke:#7c3aed,color:#2a1a4d
    class A start
    class B,D,F question
    class C,E common
    class G,H rare
```

The two green outcomes cover almost every AI service. The purple ones are real but rare — if you land there, confirm with a profile rather than an assumption.

---

## 4. Memory: reference counting, cycles, and leaks

### 4.1 Two mechanisms, not one

CPython frees most objects the instant their reference count hits zero. That is deterministic and immediate — which is why a file closed by falling out of scope usually works, and why people wrongly conclude Python has no garbage collector.

It has one, because reference counting cannot free cycles. Two objects that point at each other keep each other's count at one forever, even with no external references. The **cyclic garbage collector** exists solely to find those, and it runs over three generations: new objects start in generation 0, and anything surviving a collection is promoted toward generation 2, which is scanned least often. The bet is that most objects die young.

```python
import gc

class Node:
    def __init__(self) -> None:
        self.peer: "Node | None" = None

a, b = Node(), Node()
a.peer, b.peer = b, a       # cycle: refcount never reaches zero
del a, b                     # unreachable, but not yet freed
gc.collect()                 # the cycle collector reclaims them
```

The two mechanisms divide the work like this:

```mermaid
flowchart TD
    A["Object's last reference<br/>goes away"] --> B{"Refcount hits zero?"}
    B -- yes --> C["Freed immediately<br/>deterministic, no GC involved"]
    B -- "no — it is in a cycle" --> D["Survives, unreachable<br/>refcounting can never free it"]
    D --> E["Generation 0<br/>scanned often"]
    E -- survives --> F["Generation 1"]
    F -- survives --> G["Generation 2<br/>scanned rarely"]
    E --> H["Cycle detected<br/>and collected"]
    F --> H
    G --> H

    classDef fast fill:#d4f4dd,stroke:#2d7a4a,color:#0f2e1d
    classDef question fill:#fef3c7,stroke:#d97706,color:#3d2a05
    classDef leak fill:#fde2e2,stroke:#c0392b,color:#3d1210
    classDef gen fill:#dbeafe,stroke:#2563eb,color:#0f2444
    class A gen
    class B question
    class C fast
    class D leak
    class E,F,G gen
    class H fast
```

The green path is most objects, most of the time. The red box is the reason a garbage collector exists at all — and the reason memory can climb between collections even when your code is correct.

Since [PEP 442](https://peps.python.org/pep-0442/) (Python 3.4), objects with a `__del__` method inside a cycle are no longer treated as uncollectable and no longer pile up in `gc.garbage`. The older advice never to write `__del__` is stale — but `__del__` is still a poor cleanup hook, because you cannot control *when* it runs and exceptions inside it are swallowed. Use a context manager (F01, section 4.2) for anything whose release time matters.

### 4.2 Diagnosing the worker that grows and never shrinks

This is the production symptom, and it is worth being precise about the three distinct causes, because the fixes have nothing in common.

**A reference leak** — something is still holding the object. In this stack, the usual suspects are an unbounded conversation-history list, a module-level dict used as a cache, a logging handler holding formatted records, and `functools.lru_cache` on a *method*, which keeps `self` alive in the cache key for as long as the entry survives. That last one is documented behaviour, not a bug: the cache is on the function, shared by every instance, and every entry pins its instance.

**A reference cycle involving native memory** — the objects are collectable but the collector has not run yet, and each one holds a large off-heap buffer such as a CUDA tensor. RSS climbs even though Python is technically fine.

**Fragmentation** — the objects were freed, but the allocator has not returned the arenas to the OS. RSS stays high and there is nothing to fix in your code.

`tracemalloc` distinguishes the first from the others, because it reports allocations by the line of Python that made them:

```python
import tracemalloc

tracemalloc.start(10)
snapshot_before = tracemalloc.take_snapshot()

run_agent_batch(requests)

snapshot_after = tracemalloc.take_snapshot()
for stat in snapshot_after.compare_to(snapshot_before, "lineno")[:10]:
    print(stat)
```

A steadily growing line number across batches is a reference leak. Flat Python allocations with climbing RSS points at native memory or fragmentation instead.

::: tip
If you fork worker processes (gunicorn's `--preload`, covered in F09), call `gc.freeze()` in the parent just before forking. It moves everything currently alive into a permanent generation the collector ignores, which stops the child's first GC pass from touching — and therefore copy-on-write-duplicating — every shared page. On a worker that has just loaded a large model or index, this is the difference between sharing that memory and paying for it once per worker.
:::

---

## 5. Generators and iterators under the hood

### 5.1 A generator is a suspended stack frame

Calling a generator function runs none of its body. It builds a generator object holding a frame, and each `next()` resumes that frame until the next `yield`. This is why generators are cheap in memory regardless of how many items they eventually produce — there is exactly one frame, not a materialised list.

The property that catches people is that generators are **single-pass**. Once exhausted, a generator stays exhausted, and iterating it again yields nothing rather than raising.

```python
>>> chunks = (c for c in ["a", "b", "c"])
>>> list(chunks)
['a', 'b', 'c']
>>> list(chunks)      # silently empty, not an error
[]
```

In a retrieval pipeline this is a genuinely expensive bug, and it is worth seeing as a state machine because the failure has no error attached to it:

```mermaid
stateDiagram-v2
    [*] --> Created: chunks = (c for c in ...)
    Created --> Suspended: first next() runs to the first yield
    Suspended --> Suspended: each next() resumes the frame
    Suspended --> Exhausted: body returns, StopIteration
    Exhausted --> Exhausted: further iteration yields NOTHING<br/>silently, with no error
    Exhausted --> [*]

    note right of Suspended
        One frame, not a list.
        This is why generators
        are cheap in memory.
    end note
    note right of Exhausted
        len(list(chunks)) for a log line
        lands you here. The prompt then
        goes out with no context.
    end note
```

You build a generator of retrieved chunks, log `len(list(chunks))` for observability, and then pass the now-empty generator to the model. The prompt goes out with no context and the model hallucinates, with nothing in the logs suggesting why. If a sequence needs more than one pass, materialise it with `list()` deliberately and accept the memory.

### 5.2 `yield from` and two-way communication

`yield from` delegates to a sub-generator, forwarding values out and `send()`/`throw()` calls in, and evaluating to the sub-generator's return value.

```python
def read_source(path: str):
    for chunk in split(path):
        yield chunk
    return path                  # becomes the value of `yield from`

def read_corpus(paths: list[str]):
    for path in paths:
        finished = yield from read_source(path)
        print(f"finished {finished}")
```

Generators are also coroutines in the original sense: `send(value)` makes the paused `yield` expression evaluate to `value`, which is the mechanism `@contextmanager` and `@asynccontextmanager` (F01, section 4.2) are built on. You rarely write `send()` by hand now that `async`/`await` exists, but knowing that `yield` is an expression rather than a statement is what makes those decorators stop looking like magic.

---

## 6. Performance idioms that actually change the answer

Reach for these when profiling says to, and not before — section 8 is emphatic about the order.

### 6.1 Pick the data structure that changes the complexity

| Instead of | Use | Why |
|---|---|---|
| `list.pop(0)` / `insert(0, x)` | `collections.deque` | O(1) at both ends; the list versions are O(n) |
| `if x in big_list` in a loop | `set` | O(1) membership instead of O(n) |
| `dict.setdefault(k, []).append(v)` | `collections.defaultdict(list)` | Same behaviour, one lookup, clearer intent |
| Counting with a manual dict | `collections.Counter` | `most_common(n)` for free |
| `sorted(...)[:n]` for small `n` | `heapq.nlargest(n, ...)` | O(n log k) rather than O(n log n) |
| Repeated `bisect`-able lookups | `bisect.insort` / `bisect_left` | Binary search over a kept-sorted list |
| `result += s` in a loop | `"".join(parts)` | Avoids quadratic re-allocation |

The pattern is that each row changes an algorithm's complexity class. Micro-optimisations that do not — swapping a comprehension for a `map`, hoisting an attribute lookup into a local — are noise next to these, and cost readability.

### 6.2 Caching, and the two ways it bites

`functools.cache` (unbounded) and `functools.lru_cache(maxsize=N)` memoize on the argument tuple.

```python
from functools import lru_cache

@lru_cache(maxsize=1024)
def embed_query(text: str) -> tuple[float, ...]:
    return tuple(model.encode(text))
```

```python
>>> embed_query.cache_info()
CacheInfo(hits=340, misses=61, maxsize=1024, currsize=61)
```

Two constraints follow from the fact that the cache is a dict keyed on the arguments. First, **every argument must be hashable** — which is why the example returns a `tuple` rather than a `list`, and why passing a Pydantic model or a `dict` of options straight into a cached function fails. Second, **the cache holds strong references to the arguments**, including `self` on a cached method, so a cached method keeps every instance it was ever called on alive. Cache module-level functions; for per-instance memoization use `functools.cached_property`, which stores the value on the instance and dies with it.

### 6.3 Syntax worth having at hand

```python
# Walrus: bind and test in one expression — good for read-loops and retry guards.
while (chunk := stream.read(8192)):
    process(chunk)

# Structural pattern matching: the readable way to dispatch on a model's response shape.
match event:
    case {"type": "content_block_delta", "delta": {"text": str(text)}}:
        emit(text)
    case {"type": "tool_use", "name": name, "input": args}:
        run_tool(name, args)
    case {"type": "message_stop"}:
        finish()
    case _:
        log.warning("unhandled event", extra={"event": event})

# Protocol: structural typing, so a fake in a test satisfies the type without inheriting.
from typing import Protocol

class ModelClient(Protocol):
    async def generate(self, prompt: str) -> str: ...
```

`Protocol` is the one most under-used in this stack. It lets `FakeModelClient` from F01's testing section type-check against the real client's interface without importing or subclassing it, which keeps test doubles from dragging the production SDK into your test dependencies.

---

## 7. Interview drills

The mechanism sections above are the answers; this table is the question-shaped index into them. Each row is something asked in real senior-Python and agentic-AI interviews.

| The question | What it is really testing | The answer that lands |
|---|---|---|
| "Does the GIL mean threads are useless?" | Whether you know the lock's scope | No — it is released on I/O and inside native extensions. It only blocks parallel *pure-Python CPU* work. See §3.1. |
| "Your inference service is slow. More threads or more processes?" | Diagnosis before prescription | Neither, until profiled. If it waits on a provider, `asyncio`. If it is in PyTorch, threads already work. Processes only for pure-Python CPU work. §3.3. |
| "Why does this function remember the last call's data?" | Mutable default arguments | The default is built once at `def` time and shared by every call. Sentinel `None`. §1.1. |
| "Why do all these callbacks do the same thing?" | Late-bound closures | The closure captures the variable, not its value; resolution happens at call time. §1.3. |
| "What is `@property` actually?" | Descriptor protocol | A data descriptor — it defines `__set__`, so it takes precedence over the instance `__dict__`. §2.1. |
| "Why can I monkeypatch a method but not a property?" | Data vs non-data precedence | Methods are non-data descriptors and lose to the instance dict; properties are data descriptors and win. §2.1. |
| "`__slots__` — when and why?" | Whether you optimise by measurement | Many small uniform instances. Saves the per-instance `__dict__`; costs dynamic attributes; a non-slotted subclass silently undoes it. §2.2. |
| "Does Python have a garbage collector?" | Depth beyond refcounting | Both: immediate reference counting, plus a generational cycle collector for what refcounting cannot free. §4.1. |
| "Worker RSS grows all day. Debug it." | Real production diagnosis | Separate reference leak from uncollected cycles from fragmentation; `tracemalloc` snapshot diffs to find the first. Check history lists, module-level caches, `lru_cache` on methods. §4.2. |
| "Why did `lru_cache` cause a memory leak?" | Cache semantics | Strong references to all arguments, `self` included; on a method it pins every instance. Use `cached_property`. §6.2. |
| "Your retrieved context vanished after logging its length. Why?" | Generator exhaustion | Generators are single-pass; `list()` consumed it, and the second pass yielded nothing — silently, with no error. §5.1. |
| "Explain `super()` in a mixin chain." | MRO, not parent-class folklore | It means "next class in this instance's MRO." One mixin that skips `super()` truncates the chain. §2.3. |
| "Is `a is b` safe for equal strings?" | Interning as an implementation detail | No. Use `is` only for singletons. Literals are interned, parsed strings are not. §1.2. |
| "Should we move to the free-threaded build?" | Judgement under hype | Only for parallelizable pure-Python CPU work. It costs ~1–8% single-thread and significantly more memory. An agent service is I/O- and native-bound, so it gains nothing. §3.2. |

---

## 8. Profile before you optimize

Every idiom in section 6 is worthless applied to code that was not the bottleneck. The default tools are enough:

```bash
python -X importtime -c "import my_agent_service"    # import-time cost, often the real startup lag
python -m cProfile -s cumtime agent_batch.py | head -30
```

`cProfile` sorted by cumulative time tells you where the wall-clock went; `tracemalloc` (section 4.2) tells you where the memory went. For async code, be aware that `cProfile` attributes time to the coroutine that was running, so a long `await` shows as time in the event loop rather than in your function — which is usually the correct answer, since the time really was spent waiting.

The order that works: measure, find the one dominant cost, check whether it is I/O (fix with concurrency, F01 §3), algorithmic (fix with section 6.1), or native (fix by batching so more work happens per call into the extension). Only then consider micro-optimisation, and expect it to be irrelevant.

---

## Where this shows up in the handbook

- `docs/02-agentic-frameworks.md` — building tool callbacks in a loop hits the late-binding closure in §1.3; the mixin-style composition used by agent base classes depends on the MRO rules in §2.3.
- `docs/03-ml-frameworks-and-libraries.md` — the reason a NumPy or PyTorch workload genuinely uses many cores from one Python thread is the GIL-release behaviour in §3.1.
- `docs/07-software-engineering-practices-for-ai.md` — the memory diagnosis in §4.2 and the profiling order in §8 are the mechanics under that chapter's resiliency and operations material.
- `docs/foundations/F01-python-for-ai-engineering.md` — this doc is the runtime layer beneath F01's decorators (§2.1 here), generators (§5), and `asyncio` guidance (§3).
- `docs/foundations/F09-python-web-frameworks.md` — the fork-and-`gc.freeze()` advice in §4.2 is what makes preloaded gunicorn workers share model memory instead of duplicating it.

## Sources & further reading

- [The Python Language Reference — Data model](https://docs.python.org/3/reference/datamodel.html) — official reference for the object model, `__slots__`, and every special method named in this doc.
- [Descriptor HowTo Guide — Python docs](https://docs.python.org/3/howto/descriptor.html) — official guide to `__get__`/`__set__`, data vs non-data precedence, and how `property`, `classmethod` and methods are built, referenced in §2.1.
- [Python HOWTOs — Python support for free threading](https://docs.python.org/3/howto/free-threading-python.html) — official guide to the free-threaded build, `sys._is_gil_enabled()`, `PYTHON_GIL`, the overhead figures, and the thread-safety caveats in §3.2.
- [PEP 779 — Criteria for supported status for free-threaded Python](https://peps.python.org/pep-0779/) — the accepted PEP that made free threading officially supported in 3.14, with its performance and memory criteria.
- [PEP 734 — Multiple Interpreters in the Stdlib](https://peps.python.org/pep-0734/) — the `interpreters` module and `InterpreterPoolExecutor` in Python 3.14, referenced in §3.3.
- [`gc` — Garbage Collector interface — Python docs](https://docs.python.org/3/library/gc.html) — official docs for the generational cycle collector, `gc.freeze()`, and the post-PEP-442 handling of `__del__`, referenced in §4.
- [`functools` — Higher-order functions — Python docs](https://docs.python.org/3/library/functools.html) — official docs for `lru_cache`, `cache`, and `cached_property`, including the warning about `self` being retained, referenced in §6.2.
- [Programming FAQ — Python docs](https://docs.python.org/3/faq/programming.html) — the official write-ups of "Why are default values shared between objects?" and "Why do lambdas defined in a loop with different values all return the same result?", referenced in §1.

## Hands-on project idea

Write a small `LeakLab` module that reproduces, then fixes, each of the three memory behaviours in §4.2. Build a `ChatSession` class that appends every message to an instance list, an `@lru_cache`-decorated `embed` **method** on that class, and a pair of objects that reference each other. Drive it with a loop of a few thousand fake requests under `tracemalloc`, printing the top ten allocation sites by line every 500 iterations. Confirm you can see three distinct signatures: the history list growing linearly, the cached method pinning every `ChatSession` ever created, and the cycle that only disappears when `gc.collect()` runs. Then fix each one — a bounded `deque` for history, a module-level cached function keyed on text instead of a cached method, and `weakref` for the back-reference — and show the allocation profile going flat. Finally, add `__slots__` to whichever object you allocate most and measure the difference with `tracemalloc` rather than guessing at it.
