---
description: "Learn Python from JavaScript, side by side: control flow, collections, functions, classes, generators and asyncio, in the order a Node developer needs."
---

# Python for JavaScript Developers

## Overview

This doc exists because the rest of the foundations tier assumes you can already write Python. `F01` says so directly: "this doc is not a Python tutorial — it assumes you already write Python fluently." `F12` says the same about its comparison: "it assumes you are fluent in one and can read the other." Neither is wrong to assume that — but if you're a JavaScript or Node developer picking up Python for the first time to work through this handbook, you need something before those two. This is that doc: Python syntax, explained once, in the order a JS developer actually needs it — starting from `for` loops and `if` statements, ending at generators and `asyncio`. Every section shows the JavaScript you already know next to the Python equivalent, and links out to `F01`, `F11`, or `F12` at the point where this handbook's *other* docs pick the topic up in depth. Read this first. Then `F01` for the AI-engineering-specific mechanisms, and `F12` when you want the full gotcha-by-gotcha comparison.

## Prerequisites

None. This doc assumes JavaScript or TypeScript fluency and nothing else.

## What you'll be able to do after this doc

- Write Python's `if`/`elif`, `for`, and `while` control flow without translating from JavaScript in your head.
- Know why Python has no `switch` statement, and pick the right replacement — an `if`/`elif` chain, a dispatch dict, or a `match` statement — for a given case.
- Reach for the right built-in collection (`list`, `tuple`, `dict`, `set`) instead of defaulting to a JavaScript `Array`/`Object` habit that doesn't fit.
- Write functions with default arguments, `*args`/`**kwargs`, and `lambda`, and know how each differs from its JS counterpart.
- Read a `class` block, a `try`/`except`, and an `import` statement without hesitating.
- Explain, at a syntax level, what a Python generator and an `async def` function do — enough to read `F01 §4` and `F11 §5` without stalling on the basics first.
- Know which standard-library and third-party tools are the Python equivalents of the Node tools you already reach for.

---

## How this doc fits with the rest of the Python tier

```mermaid
flowchart LR
    A["F14 — you are here<br/>Python syntax, taught<br/>from JS"] --> B["F01 — Python for<br/>AI Engineering<br/>type hints, Pydantic,<br/>decorators, asyncio depth"]
    A --> C["F12 — Python vs JS/TS<br/>the gotcha table,<br/>concurrency & object-model<br/>comparison"]
    B --> D["F11 — Python Internals<br/>the GIL, MRO, generators<br/>under the hood"]
    C --> D

    classDef here fill:#dbeafe,stroke:#2563eb,color:#0f2444
    classDef next fill:#d4f4dd,stroke:#2d7a4a,color:#0f2e1d
    class A here
    class B,C,D next
```

`F14` teaches syntax. `F01` teaches why that syntax matters for this handbook's AI stack. `F12` teaches where Python and JS quietly diverge once you already know both. `F11` goes under the hood of the interpreter itself. Each doc owns its layer — this one won't repeat what those three already explain well.

---

## 1. The basics: values, variables, printing

No semicolons, no `var`/`let`/`const` — one keyword-free assignment form — and blocks are defined by indentation, not braces.

```python
name = "agent"          # no declaration keyword; rebinding is just reassignment
count = 3
is_ready = True         # capital T/F — not true/false

print(f"{name} is ready: {is_ready}")   # f-string ≈ a template literal
```

```javascript
const name = "agent";
let count = 3;
const isReady = true;

console.log(`${name} is ready: ${isReady}`);
```

A `#` starts a comment (JS's `//`). Indentation is **significant** — it *is* the block delimiter, conventionally 4 spaces. Mixing tabs and spaces is an error, not a style complaint.

---

## 2. Conditionals

```python
score = 82

if score >= 90:
    grade = "A"
elif score >= 80:
    grade = "B"
else:
    grade = "C"

grade = "A" if score >= 90 else "B"     # ternary — value first, condition second
```

```javascript
let grade;
if (score >= 90) {
  grade = "A";
} else if (score >= 80) {
  grade = "B";
} else {
  grade = "C";
}

const grade2 = score >= 90 ? "A" : "B";  // condition first
```

`elif`, not `else if` — one word, because there's no nested block to close. Note the ternary reads backwards from JS: `value_if_true if condition else value_if_false`.

Python's truthiness mostly matches JS (`0`, `""`, `None`, empty collections are all falsy), but there's one real trap for a JS developer: **`[]` and `{}` are falsy in Python**, unlike JavaScript where they're truthy. `F12 §5` has the full gotcha table if you want every divergence in one place — this is the one that costs the most debugging time going in *either* direction.

---

## 3. Loops

Python's `for` always iterates over something iterable — there is no C-style `for (let i = 0; ...)`.

```python
fruits = ["apple", "banana", "cherry"]

for fruit in fruits:
    print(fruit)

for i in range(5):          # 0, 1, 2, 3, 4 — range() replaces the counting for-loop
    print(i)

for i, fruit in enumerate(fruits):   # index + value together
    print(i, fruit)

i = 0
while i < 3:
    print(i)
    i += 1                    # no ++ or -- in Python at all
```

```javascript
const fruits = ["apple", "banana", "cherry"];

for (const fruit of fruits) {
  console.log(fruit);
}

for (let i = 0; i < 5; i++) {
  console.log(i);
}

fruits.forEach((fruit, i) => console.log(i, fruit));

let i = 0;
while (i < 3) {
  console.log(i);
  i++;
}
```

`break` and `continue` work exactly like JS. One construct with no JS equivalent: a loop's `else` clause runs only if the loop finished **without** hitting `break` — useful for a "search and report not-found" pattern without a separate flag variable.

**Comprehensions** are the idiom to reach for instead of `.map()`/`.filter()` chains — they build a new list, dict, or set in one expression:

```python
squares = [x * x for x in range(10)]
evens = [x for x in range(10) if x % 2 == 0]
lookup = {x: x * x for x in range(5)}
```

```javascript
const squares = Array.from({ length: 10 }, (_, x) => x * x);
const evens = Array.from({ length: 10 }, (_, x) => x).filter(x => x % 2 === 0);
const lookup = Object.fromEntries(Array.from({ length: 5 }, (_, x) => [x, x * x]));
```

The Python version is shorter because the comprehension *is* the language's native loop-and-collect syntax, not a workaround. `F12 §8`'s idiom table has more of these side by side once you're comfortable.

---

## 4. Where's `switch`?

Python has never had a `switch` statement. For most of Python's life, the answer to "I want to branch on a value" was one of two idioms; since Python 3.10 there's a third, more powerful one — but it is not a drop-in replacement for `switch`, so picking the right tool matters.

```mermaid
flowchart TD
    A["Translating a JS switch"] --> B{"Few branches,<br/>simple values?"}
    B -- yes --> C["if / elif / else chain<br/>— just do this"]
    B -- no --> D{"Dispatching to<br/>different functions?"}
    D -- yes --> E["dict mapping value → function<br/>— the classic Python idiom"]
    D -- no --> F{"Matching shape:<br/>tuples, classes, nested data?"}
    F -- yes --> G["match statement (3.10+)<br/>structural pattern matching"]
    F -- no --> C

    classDef question fill:#fef3c7,stroke:#d97706,color:#3d2a05
    classDef good fill:#d4f4dd,stroke:#2d7a4a,color:#0f2e1d
    class A good
    class B,D,F question
    class C,E,G good
```

**`if`/`elif` chain** — the default for a handful of simple value comparisons:

```python
if status == "pending":
    handle_pending()
elif status == "done":
    handle_done()
else:
    handle_unknown()
```

**Dispatch dict** — the idiomatic replacement when a JS `switch` exists purely to pick a function to call. No fall-through semantics to reason about:

```python
handlers = {
    "pending": handle_pending,
    "done": handle_done,
}
handlers.get(status, handle_unknown)()
```

**`match` statement (Python 3.10+)** — Python's actual structural pattern matching. It's overkill for simple value dispatch, but it's the right tool once you're matching on shape — tuples, lists, class instances, or dict keys — rather than a single flat value:

```python
match command.split():
    case ["go", direction]:
        move(direction)
    case ["look"]:
        describe_room()
    case ["get", *items] if items:
        pick_up(items)
    case _:
        print("unknown command")
```

```javascript
switch (command) {
  case "look":
    describeRoom();
    break;
  default:
    console.log("unknown command");
}
// A JS switch can't destructure the way `case ["go", direction]` does —
// this is the one direction where Python's tool is strictly more capable.
```

Three real differences from `switch`: no fall-through (each `case` is independent, no `break` needed), patterns can destructure and bind variables (`direction` above is bound from the match), and a `case` can carry an `if` guard. See the [PEP 636 tutorial](https://peps.python.org/pep-0636/) in Sources for the full pattern grammar — mapping patterns, OR patterns (`case "n" | "north":`), and class patterns.

---

## 5. Collections

| JavaScript | Python | Ordered? | Mutable? | Duplicates? |
|---|---|---|---|---|
| `Array` | `list` | yes | yes | yes |
| — (frozen array, awkward) | `tuple` | yes | **no** | yes |
| `Object` / `Map` | `dict` | insertion-ordered | yes | keys unique |
| `Set` | `set` | no | yes | **no** |

```python
nums = [1, 2, 3]              # list — like Array
point = (10, 20)               # tuple — immutable, often a function's return type
person = {"name": "Ana", "age": 30}   # dict — like Object/Map
tags = {"python", "javascript"}       # set — like Set

nums.append(4)
person["role"] = "engineer"
```

```javascript
const nums = [1, 2, 3];
const point = Object.freeze([10, 20]);   // closest JS equivalent — still awkward
const person = { name: "Ana", age: 30 };
const tags = new Set(["python", "javascript"]);

nums.push(4);
person.role = "engineer";
```

The one with no clean JS equivalent is `tuple`: an immutable, fixed-size sequence, used constantly for multi-value returns (`def divmod(a, b): return a // b, a % b`) and as dict keys, since lists can't be hashed but tuples can. `F12 §5` covers the deeper collection gotchas — key ordering, shallow copying, and default sort behavior — once this table feels natural.

---

## 6. Functions

```python
def greet(name, greeting="Hello"):      # default argument
    return f"{greeting}, {name}!"

def total(*args, **kwargs):             # *args → tuple, **kwargs → dict
    print(args, kwargs)

total(1, 2, 3, unit="kg")               # (1, 2, 3) {'unit': 'kg'}

square = lambda x: x * x                # lambda — expression only, no statements
```

```javascript
function greet(name, greeting = "Hello") {
  return `${greeting}, ${name}!`;
}

function total(...args) {               // rest params → array
  console.log(args);
}

const square = (x) => x * x;            // arrow function — can hold statements too
```

Two differences worth flagging. First, `**kwargs` has no single JS equivalent — the closest is destructuring an options object, but Python collects *arbitrary* named arguments into a dict without the caller declaring a shape up front. Second, Python's `lambda` is strictly a one-expression function with no statements and no block body; anything more complex needs a real `def`. JS arrow functions have no such restriction.

Closures work the same way conceptually in both languages — a nested function keeps a live reference to variables from its enclosing scope — but Python needs the `nonlocal` keyword to *rebind* (not just read) an outer variable from inside a nested function; JS has no equivalent because `let`/`const` closures allow reassignment by default.

---

## 7. Classes

```python
class Agent:
    def __init__(self, name):        # constructor
        self.name = name

    def run(self):
        return f"{self.name} is running"

class Researcher(Agent):             # inheritance
    def run(self):
        return f"{super().run()} (research mode)"
```

```typescript
class Agent {
  name: string;
  constructor(name: string) {
    this.name = name;
  }
  run() {
    return `${this.name} is running`;
  }
}

class Researcher extends Agent {
  run() {
    return `${super.run()} (research mode)`;
  }
}
```

`self` is Python's `this` — but unlike `this`, it's an ordinary parameter you write explicitly on every method, not something the runtime injects based on call site. That's a deliberate design choice with a real consequence: a Python method never loses track of its instance the way a JS method does when you extract it and call it unbound. `F12 §4` covers this — and the rest of the prototype-chain-vs-MRO comparison — in depth; this section is only enough syntax to read a class block.

---

## 8. Error handling

```python
try:
    result = risky_call()
except ValueError as e:
    print(f"bad value: {e}")
except (TypeError, KeyError) as e:      # catch multiple types in one clause
    print(f"other error: {e}")
else:
    print("no exception — only runs if the try block succeeded")
finally:
    cleanup()
```

```typescript
try {
  const result = riskyCall();
} catch (e: unknown) {
  if (e instanceof RangeError) {
    console.log(`bad value: ${e}`);
  } else {
    console.log(`other error: ${e}`);
  }
} finally {
  cleanup();
}
```

`finally` behaves identically in both. The two differences: Python's `except SomeType` filters by exception class directly, where TypeScript's `catch` binding is `unknown` and you narrow it yourself with `instanceof`; and Python has an `else` clause with no JS equivalent — code that should run only when nothing went wrong, kept separate from the `try` body so a bug in the success-path code doesn't get silently caught by the same `except`.

---

## 9. Modules and packages

```python
# math_utils.py
def add(a, b):
    return a + b

# main.py
import math_utils
from math_utils import add
from math_utils import add as plus

if __name__ == "__main__":     # only runs when executed directly, not when imported
    print(add(2, 3))
```

```javascript
// mathUtils.js
export function add(a, b) {
  return a + b;
}

// main.js
import { add } from "./mathUtils.js";
console.log(add(2, 3));
```

A directory becomes an importable **package** the same way `node_modules` structure implies module boundaries in JS — by convention plus a marker file (`__init__.py`), covered in the [modules tutorial](https://docs.python.org/3/tutorial/modules.html) in Sources.

Installing third-party code is `pip install <name>` (or this handbook's tool of choice, `uv add <name>` — `F01 §5`) against a `pyproject.toml`, the rough equivalent of `npm install` against `package.json`. It looks like the same workflow, and for a single project it mostly is. Where it stops looking the same — one global interpreter instead of a per-project `node_modules`, no side-by-side versions of the same package, native-extension wheels — is real depth this doc won't repeat: **`F12 §6`** is the canonical comparison, written for exactly this jump.

---

## 10. Iterators and generators

A generator is a function that produces values one at a time and **pauses** between them, instead of computing a whole list up front.

```python
def countdown(n):
    while n > 0:
        yield n
        n -= 1

for number in countdown(3):
    print(number)          # 3, 2, 1 — one at a time, computed lazily
```

```javascript
function* countdown(n) {
  while (n > 0) {
    yield n;
    n--;
  }
}

for (const number of countdown(3)) {
  console.log(number);
}
```

The `yield` keyword works almost identically in both languages: calling the function doesn't run it — it returns a generator object — and each `next()` call resumes execution until the next `yield`.

```mermaid
sequenceDiagram
    participant Caller
    participant Generator as countdown(3)
    Caller->>Generator: next()
    Generator-->>Caller: yield 3 (paused here)
    Caller->>Generator: next()
    Generator-->>Caller: yield 2 (paused here)
    Caller->>Generator: next()
    Generator-->>Caller: yield 1 (paused here)
    Caller->>Generator: next()
    Generator-->>Caller: StopIteration / done: true
```

Why this matters beyond syntax: a generator never holds the whole sequence in memory, which is exactly the shape of a token stream from an LLM. `F01 §4.1` picks this up from here and shows the streaming pattern this handbook actually uses; `F11 §5.1` goes one level deeper — a Python generator is, literally, a suspended stack frame the interpreter can resume, which is worth knowing once the syntax stops needing your attention.

---

## 11. Threads, processes, and why Python's story is different

Node's concurrency story is simple to state: one thread runs your JS, I/O is async and cheap, CPU-bound work needs a `worker_thread`. Python's `threading` module looks like it offers something more — real OS threads — but CPython's **GIL** means only one thread executes Python bytecode at a time, so `threading` speeds up I/O-bound work (waiting on a socket or a file) and does essentially nothing for CPU-bound work. For real CPU parallelism, Python reaches for `multiprocessing` (separate processes, no shared GIL) instead of more threads.

```python
import asyncio

async def fetch(url):
    await asyncio.sleep(1)      # stands in for a network call
    return f"data from {url}"

async def main():
    results = await asyncio.gather(
        fetch("a.com"), fetch("b.com"), fetch("c.com")
    )
    print(results)

asyncio.run(main())
```

```javascript
async function fetch(url) {
  await new Promise((r) => setTimeout(r, 1000));
  return `data from ${url}`;
}

async function main() {
  const results = await Promise.all([fetch("a.com"), fetch("b.com"), fetch("c.com")]);
  console.log(results);
}

main();
```

`async`/`await` and `asyncio.gather` map almost directly onto `async`/`await` and `Promise.all` — same idea, same one-event-loop-per-thread model, same trap: a blocking synchronous call inside an `async def` freezes the whole event loop exactly the way a blocking call inside a JS `async` function does. This doc stops at the syntax. The GIL itself — what it actually protects, when it's released, and what changed with the 3.14 free-threaded build — is `F11 §3`'s job. The full concurrency-model comparison against Node, including `worker_threads` and when you'd reach for each option in either language, is `F12 §3`'s.

---

## 12. Standard library and common third-party tools

A quick map from Node instincts to Python equivalents, so you know what to search for:

| You'd reach for in Node | Python equivalent | Notes |
|---|---|---|
| `fetch` / `axios` | `httpx` | `requests` is the older, sync-only default; `httpx` adds async — `F13 §1` |
| `JSON.parse` / `JSON.stringify` | `json.loads` / `json.dumps` | stdlib, no install needed |
| `path` | `pathlib` | `Path("a") / "b"` overloads `/` for joining paths |
| `zod` | `pydantic` | runtime validation + schema generation — `F01 §1`, `F12 §2.2` |
| `jest` / `vitest` | `pytest` | `F01 §6` covers fixtures and parametrization |
| `eslint` / `prettier` | `ruff` | lint and format in one tool — `F13 §7` |
| `dotenv` | `pydantic-settings` | typed, validated environment config — `F13 §2` |
| `npm` / `package.json` | `uv` / `pyproject.toml` | `F01 §5`, `F12 §6` |

---

## Where this shows up in the handbook

- `docs/foundations/F01-python-for-ai-engineering.md` — the next read. Assumes everything in this doc and builds the AI-stack-specific mechanisms (type hints as a runtime contract, decorators, `asyncio` depth, pytest) on top of it.
- `docs/foundations/F12-python-vs-javascript-typescript.md` — the deep comparison for once you're fluent in both: the full gotcha table, the object-model divergence, and why Python packaging is genuinely harder, not just differently spelled.
- `docs/foundations/F11-python-internals-and-interview-scenarios.md` — §3 (the GIL) and §5 (generators as suspended stack frames) are where §10 and §11 of this doc go next.
- `docs/foundations/F13-python-package-toolbelt.md` — the concrete libraries behind §12's table.

## Sources & further reading

- [Control Flow Tools — Python tutorial](https://docs.python.org/3/tutorial/controlflow.html) — official coverage of `if`, `for`, `range()`, `break`/`continue`, and the loop `else` clause used in §2 and §3.
- [The match statement — Python language reference](https://docs.python.org/3/reference/compound_stmts.html#the-match-statement) — the formal grammar for every pattern type used in §4.
- [PEP 636 — Structural Pattern Matching: A Tutorial](https://peps.python.org/pep-0636/) — the approachable, example-driven tutorial for `match`, referenced in §4.
- [switch — MDN](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Statements/switch) — the JavaScript side of §4's comparison, including strict-equality matching and fall-through.
- [9.9. Generators — Python tutorial](https://docs.python.org/3/tutorial/classes.html#generators) — `yield`, automatic `__iter__`/`__next__`, and why generators are shorter than class-based iterators, used in §10.
- [function\* — MDN](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Statements/function*) — the JavaScript generator syntax compared against Python's in §10.
- [Coroutines and Tasks — asyncio](https://docs.python.org/3/library/asyncio-task.html) — `asyncio.gather`, `Task`, and why calling a coroutine doesn't run it without `await`, used in §11.
- [threading — Python documentation](https://docs.python.org/3/library/threading.html) — the module's own statement of what the GIL does to CPU-bound threads and why I/O-bound work is still a fit, used in §11.
- [6. Modules — Python tutorial](https://docs.python.org/3/tutorial/modules.html) — `import` variants, packages, `__init__.py`, and the `__name__ == "__main__"` idiom used in §9.
- [Installing Packages — Python Packaging User Guide](https://packaging.python.org/en/latest/tutorials/installing-packages/) — `pip`, virtual environments, and what "package" means in Python packaging, used in §9.

## Hands-on project idea

Port a small script you already have in Node — a CLI that reads a JSON file, filters and transforms a list of records, and prints a summary — into Python, section by section, using nothing but what's in this doc:

1. Write it first with plain `for` loops and `if`/`elif`, then rewrite the filter/transform step as a comprehension (§3) and compare readability.
2. Add a `match` statement (§4) that branches on a `"type"` field in each record, and a dispatch dict version of the same branch. Notice which one you'd actually choose in review.
3. Turn one record-processing function into a generator (§10) that yields results one at a time instead of building a list, and print memory usage before and after on a large input file.
4. Finish by wrapping the "load records" step in `asyncio.gather` (§11) against three fake URLs using `asyncio.sleep` as a stand-in for the network call, and time it against a sequential version — the speedup is the same shape as `Promise.all`'s.

When this feels natural, move to `F01` — it picks up exactly where this doc's generators and `asyncio` sections stop.
