---
description: "Package and deploy AI services in containers: smaller images, placing model weights, readiness vs liveness, and when Kubernetes is worth it."
---

# Containers & Deployment for AI Services

## Overview

An AI service is a normal container until it isn't: the image is ten times bigger because of CUDA and torch, the thing it needs most (model weights) is too large to `COPY` casually, and "is this container ready" stops meaning "did the process start" and starts meaning "has it finished loading several gigabytes into memory." None of that is exotic once you name it, but it breaks assumptions baked into most Docker and Kubernetes tutorials, which are written against a stateless web app that starts in under a second. This doc covers the mechanisms specific to packaging and running an AI/LLM service in a container — build efficiency, weight placement, health semantics, and just enough Kubernetes to know when you need it — deliberately stopping short of a Kubernetes tutorial or a CI/CD pipeline, both of which are owned elsewhere in this handbook.

## What you'll be able to do after this doc

- Structure a Dockerfile for a Python AI service with multi-stage builds and cache-friendly layer ordering, and explain why these images end up so large in the first place.
- Choose, with justification, between baking model weights into an image, mounting them as a volume, or fetching them at startup.
- Diagnose an OOM-killed inference container from its symptoms rather than guessing.
- Explain the difference between a liveness/readiness/startup probe and configure the right one for a container that loads a large model before it can serve traffic.
- Describe what a Kubernetes Deployment, Service, and HorizontalPodAutoscaler each do, and state the concrete signal that means you need Kubernetes rather than a managed runtime.
- Implement graceful shutdown for a container mid-way through a multi-minute agent request.

---

## Docker images for Python AI services

A typical Python web service image is tens of megabytes. A typical AI service image is gigabytes, because the CUDA runtime, cuDNN, and a framework like PyTorch together routinely add 4-8 GB before your own code or dependencies are counted. Two disciplines keep this from spiraling further.

**Multi-stage builds** separate what you need to *build* the application from what you need to *run* it. A build stage can include compilers, dev headers, and package build caches; only the final stage's contents ship in the image you deploy.

```dockerfile
# Stage 1: install dependencies (this layer is cached until requirements.txt changes)
FROM python:3.12-slim AS builder
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir --target=/deps -r requirements.txt

# Stage 2: runtime image — only the installed packages and app code, nothing else
FROM python:3.12-slim
WORKDIR /app
COPY --from=builder /deps /usr/local/lib/python3.12/site-packages
COPY . .
CMD ["python", "serve.py"]
```

**Layer caching order** matters independently of multi-stage builds: Docker reuses a layer unchanged from a previous build as long as nothing that produced it — its instruction and everything before it — has changed. Copying `requirements.txt` and installing dependencies *before* copying application code means an ordinary code change doesn't invalidate (and re-run) the dependency install, which for a `torch`/`transformers` stack can be the difference between a 20-second build and a 10-minute one. Put what changes least often first.

**`.dockerignore`** keeps the build context itself small and prevents accidental inclusion of things like local virtual environments, `.git`, datasets, or cached model weights that happen to sit in the project directory — anything matched by it is never sent to the Docker daemon in the first place, so it can't leak into a layer by accident.

```
# .dockerignore
.git
.venv
__pycache__/
*.pyc
.env
models/
*.ckpt
notebooks/
```

## Model weights: bake in, mount, or fetch at startup

The model's weight files are usually the single largest thing in the deployment, and where you put them is a genuine trade-off, not a solved problem:

- **Bake into the image** (`COPY` the weights in at build time). Every container start is immediately ready to serve — no download, no dependency on an external store being reachable — but the image itself becomes huge, every model update means rebuilding and re-pushing a multi-gigabyte image, and registry storage/pull costs scale with every version you keep.
- **Mount as a volume** (weights live on a persistent volume or network filesystem attached at pod start). Images stay small and generic — the same image can serve different models depending on what's mounted — but the container now depends on that volume being attached and populated correctly, and cold-start time depends on the mount's read throughput rather than a registry pull.
- **Fetch at startup** (the container downloads weights from object storage or a model hub on boot). Keeps the image smallest and the model swap simplest — change a config value, not a build — at the cost of every fresh container needing a network round-trip proportional to model size before it can pass a readiness check, and a hard dependency on that storage being available and fast at exactly the moment you're trying to scale up.

The cold-start trade-off is the throughline: baking in front-loads cost into the image build (paid once), mounting front-loads it into infrastructure setup (paid per environment), and fetching at startup pays it on every single container start (paid every time you scale). For inference services that autoscale frequently, that last option can turn a scale-up event into a multi-minute wait exactly when you need capacity fastest — which is why high-QPS inference deployments lean toward baked-in or pre-warmed-volume approaches, and why fetch-at-startup is more common for lower-traffic or infrequently-scaled services where simplicity wins.

## Configuration, secrets, and resource limits

Configuration reaches a container two ways: **environment variables** (simple values — a log level, a feature flag, a base URL) and **mounted files** (larger or structured config, and — per `docs/foundations/F06-auth-identity-and-secrets.md` — secrets fetched from a secrets manager and mounted at a known path rather than baked into the image or passed as a plain env var visible in `docker inspect`). Keep the distinction in mind: env vars are easy but visible to anything that can introspect the running container or process; mounted secret files, refreshed by an agent or sidecar, are the better default for anything sensitive.

**Resource limits** — memory and CPU ceilings set on the container — are where AI workloads misbehave in a distinctive way. A request that pushes memory past its limit gets **OOM-killed**: the kernel (or container runtime) terminates the process outright, with no exception raised inside your application and no stack trace in your logs, because the process didn't get a chance to run any of its own error-handling code. Whoever was waiting on that request doesn't get a clean error response either — they typically see a dropped connection, a timeout, or a generic gateway error (502/504) from whatever sits in front of the container, because nothing ever produced an HTTP response at all. This is what makes it "mysterious": there's no log line, no traceback, just a request that silently vanished mid-flight, and the fix (raise the memory limit, or find the batch size / context length that's blowing past it) only becomes obvious once you know to check the container runtime's OOM events rather than the application's own logs.

::: tip
If an inference container is dying under load with no application-level error, check the container runtime's OOM flag before spending time reading application code that never got the chance to fail on its own terms:

```bash
docker inspect <container> --format='{{.State.OOMKilled}}'
# On Kubernetes, look for "Reason: OOMKilled" on the last termination:
kubectl describe pod <pod> | grep -A2 "Last State"
```
:::

## Health versus readiness

For most services, "the process is running" and "the process can serve a request" happen at almost the same moment, so the distinction between liveness and readiness rarely matters in practice. For an AI service loading a multi-gigabyte model into memory (or onto a GPU) on startup, the gap between the two can be tens of seconds to minutes — and treating them as the same thing means traffic gets routed to a container that is technically alive but has nothing loaded yet, producing failed or absurdly slow requests right after every deploy or scale-up event.

- A **liveness probe** answers "is this process still functioning, or should it be restarted" — it catches deadlocks and unrecoverable hangs, and runs continuously for the container's whole life.
- A **readiness probe** answers "should traffic be routed here right now" — a container can be alive and failing readiness for a long time (still loading a model) without anything being wrong.
- A **startup probe** exists specifically for the gap between the two: it runs first, gates the other two probes until it succeeds, and gives a slow-initializing container a generous, separate time budget instead of forcing the liveness probe's normal interval to also cover worst-case model-load time.

```yaml
startupProbe:
  httpGet: { path: /healthz, port: 8080 }
  periodSeconds: 10
  failureThreshold: 60      # up to 10 minutes to finish loading the model
readinessProbe:
  httpGet: { path: /ready, port: 8080 }   # true only once the model is loaded
  periodSeconds: 5
livenessProbe:
  httpGet: { path: /healthz, port: 8080 } # true as long as the process is responsive
  periodSeconds: 10
  failureThreshold: 3
```

`/healthz` here just confirms the process is up and responding; `/ready` should check something real — that the model object is loaded and a trivial inference actually succeeds — because "the HTTP server started" and "the model is usable" are genuinely different facts about the process.

## Kubernetes: what and when

At the level this doc needs: a **Deployment** describes the desired state of a set of identical pods (which image, how many replicas, resource limits) and reconciles reality toward it — restarting failed pods, rolling out new versions gradually. A **Service** gives that shifting set of pods a stable network identity, routing traffic only to pods currently passing their readiness probe. A **HorizontalPodAutoscaler (HPA)** changes the replica count in response to observed metrics — CPU/memory by default, or custom metrics like queue depth or in-flight request count, which tends to be the more meaningful signal for inference workloads where CPU usage doesn't track load the way it does for a typical web service.

**GPU scheduling** is a node-selection problem, not a new abstraction: nodes with GPUs run a device plugin that exposes a schedulable resource (`nvidia.com/gpu`, for example), and a pod requests it in its resource `limits` like any other resource — Kubernetes places the pod only on a node with GPU capacity to spare. Heterogeneous GPU fleets add node labels and node affinity rules on top so a pod lands on the right GPU generation, but the core mechanism is ordinary bin-packing with one more resource type.

**The honest "do you need this" signal.** `docs/08-system-and-data-architecture-patterns.md` already makes the broader build-vs-buy case for managed agent platforms — that argument applies here without modification. Kubernetes earns its operational cost when you have several distinct services to schedule together, genuinely variable load that benefits from custom autoscaling logic, or GPU/CPU heterogeneity across workloads that a simpler platform can't express. If you're running one or two inference services with fairly predictable load, a managed container runtime (one that takes an image and handles scaling, health checks, and routing for you) gets you the same reliability with none of the cluster operations — don't reach for Kubernetes by default just because it's the industry-standard answer; reach for it when the scheduling problem you actually have is bigger than a managed runtime can express.

```mermaid
flowchart LR
    A[docker build<br/>multi-stage] --> B[Image in registry]
    B --> C[Deployment rollout<br/>new pod scheduled]
    C --> D{Startup probe<br/>passing?}
    D -- no, still loading model --> D
    D -- yes --> E{Readiness probe<br/>passing?}
    E -- no --> E
    E -- yes --> F[Service routes traffic<br/>to this pod]
    F --> G{Liveness probe<br/>still passing?}
    G -- no --> H[Pod restarted]
    G -- yes --> F
```

## Graceful shutdown

An agent request can legitimately run for minutes — several tool calls, a few model round-trips. Killing the container the instant a deploy or scale-down decision is made drops that request mid-flight, which for an irreversible or expensive tool call (a write, a purchase, a long generation) is worse than a slow deploy. Kubernetes' answer is a grace period: on termination, a pod is sent `SIGTERM` and given `terminationGracePeriodSeconds` (30s by default, and worth raising explicitly for agent workloads) before a final `SIGKILL`. The application is responsible for using that window well:

```python
import signal

draining = False

def handle_sigterm(signum, frame):
    global draining
    draining = True   # stop accepting new work, let in-flight requests finish

signal.signal(signal.SIGTERM, handle_sigterm)
```

Paired with the Service-level mechanics: once a pod is marked for termination, it should also start failing its readiness probe (or be removed from the Service's endpoints directly, which Kubernetes does automatically on pod deletion) so no *new* requests are routed to it, while requests already in flight are allowed to run to completion within the grace period. For an agent request that can genuinely exceed the default 30 seconds, raise `terminationGracePeriodSeconds` to comfortably cover your slowest realistic request rather than leaving the default in place and hoping nothing is mid-flight when a deploy happens.

## Where this shows up in the handbook

- `docs/07-software-engineering-practices-for-ai.md` — CI/CD pipelines, testing, and eval gating that produce the image this doc describes building and running.
- `docs/08-system-and-data-architecture-patterns.md` — the build-vs-buy case for managed agent platforms, which this doc's Kubernetes section leans on directly.
- `docs/05-llm-application-development.md` — vLLM/Ollama serving comparison for what actually runs inside the container described here.
- `docs/foundations/F06-auth-identity-and-secrets.md` — the secrets-manager pattern behind the runtime secret injection mentioned above.
- `docs/foundations/F08-observability-and-tracing.md` — observability for what's running inside the container (referenced, not covered, here).

## Sources & further reading

- [Multi-stage builds — Docker Docs](https://docs.docker.com/build/building/multi-stage/) — the official reference for multi-stage Dockerfiles and `COPY --from`.
- [Building best practices — Docker Docs](https://docs.docker.com/build/building/best-practices/) — `.dockerignore`, minimal base images, and image-size guidance.
- [Liveness, Readiness, and Startup Probes — Kubernetes](https://kubernetes.io/docs/concepts/configuration/liveness-readiness-startup-probes/) — the authoritative definitions and configuration options for all three probe types.
- [Pod Lifecycle — Kubernetes](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/) — `SIGTERM`, `terminationGracePeriodSeconds`, and the full pod termination flow.
- [Horizontal Pod Autoscaling — Kubernetes](https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale/) — how an HPA scales replica count against CPU, memory, or custom metrics.
- [Schedule GPUs — Kubernetes](https://kubernetes.io/docs/tasks/manage-gpus/scheduling-gpus/) — device plugins and GPU resource requests/limits for node scheduling.

## Hands-on project idea

Containerize a small local model-serving script (any lightweight model you can load in a few seconds is fine for iteration, then swap in something larger to feel the real cold-start cost). Write a multi-stage Dockerfile with a proper `.dockerignore`, and confirm with `docker history` that build-only dependencies don't appear in the final image's layers. Add a `/healthz` endpoint that returns immediately and a `/ready` endpoint that returns false until the model object is fully loaded, and prove the difference by hammering the container with requests during the loading window. Finally, set a memory limit deliberately too low, trigger an OOM kill under load, and confirm you can find the `OOMKilled` reason via `docker inspect` or `kubectl describe pod` — the goal is to have seen the "mysterious" failure once on purpose so you recognize it immediately when it happens for real.
