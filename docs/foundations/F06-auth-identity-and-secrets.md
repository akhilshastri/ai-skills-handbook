---
description: "OAuth 2.1, PKCE, JWTs and secrets for AI systems, including how MCP authorization works and why an MCP server is an OAuth resource server."
---

# Auth, Identity & Secrets for AI Systems

## Overview

Every chapter in this handbook eventually calls something that isn't the model itself: a tool server, an MCP server, a vector store, another agent. None of that works without an answer to two questions — *who is calling*, and *what are they allowed to do* — and almost every real system answers both with OAuth, JWTs, and a secrets store, not with a hand-rolled scheme. This is also the handbook's biggest coverage gap: MCP's own authorization model is built entirely on OAuth 2.1, yet nothing so far has explained what OAuth 2.1 is, why an MCP server counts as an OAuth *resource server*, or why a spec called "Resource Indicators" exists at all. This doc closes that gap at the mechanism level — the RFCs, the token formats, the failure modes — rather than at the vendor level. Get the concepts here right and every "add auth to this MCP server / agent / tool" task in the rest of the stack stops being guesswork.

## What you'll be able to do after this doc

- Explain what changed between OAuth 2.0 and OAuth 2.1, and correctly describe OAuth 2.1's current standards-track status rather than assuming it's a finished RFC.
- Trace the MCP authorization flow end to end: resource server discovery, client registration, the authorization-code-with-PKCE grant, and the `resource` parameter that binds a token to one specific server.
- Explain why RFC 8707 Resource Indicators exist and what breaks without them.
- Explain how an MCP client obtains a `client_id` (Client ID Metadata Documents vs. deprecated Dynamic Client Registration vs. pre-registration), and why registered credentials are bound to the authorization server that issued them.
- Read a JWT's structure, verify its signature via JWKS, and name the two claims that most token-validation bugs skip.
- Choose between client credentials and workload identity for service-to-service auth, and explain why the latter replaces long-lived static keys.
- Design a secrets-handling flow for an AI service that accounts for the AI-specific leak paths: prompts, traces, and eval datasets.
- Explain the confused-deputy problem in agent systems and name the mechanism (token exchange, scoped delegation) that mitigates it.

---

## OAuth 2.1 versus OAuth 2.0

OAuth 2.0 (RFC 6749) shipped in 2012 as a framework with several optional, mutually incompatible ways to get a token. Over the following decade, the OAuth working group published a long series of best-practice documents explaining which of those options were actually safe. **OAuth 2.1** is the effort to fold those best practices directly into one consolidated specification instead of leaving implementers to go find them. The practical changes that matter for an AI engineer:

- **PKCE (Proof Key for Code Exchange, RFC 7636) becomes required for authorization-code flows**, for both public clients (a CLI tool, a desktop app, an MCP client with no way to keep a secret) and confidential clients. PKCE stops an intercepted authorization code from being redeemed by anyone other than the client that requested it — the client generates a random `code_verifier`, sends its hash (`code_challenge`) with the authorization request, and must present the original verifier at the token exchange for the codes to match.
- **Authorization responses carry an issuer check (RFC 9207).** PKCE protects the code exchange from an attacker who *intercepts* the authorization code; it does nothing if the client is tricked into sending that code to the wrong authorization server in the first place — a "mix-up attack," a real risk once a client talks to more than one authorization server. RFC 9207 adds an `iss` parameter to the authorization response so the client can confirm which authorization server actually issued it. MCP's current spec requires clients to record the issuer they expect *before* redirecting the user, and to validate a present `iss` against that recorded value before ever sending the authorization code to a token endpoint.
- **The implicit grant is removed.** It returned access tokens directly in a URL fragment, which meant tokens ended up in browser history, server logs, and the `Referer` header. Authorization-code-plus-PKCE replaces it even for browser-based apps.
- **The resource owner password credentials grant is removed.** It had a client collect the user's actual username and password, which trains users to type credentials into third-party software — the opposite of what OAuth exists to prevent.
- **Exact redirect URI matching is required**, closing open-redirect loopholes that partial-matching rules used to allow.

::: warning
**OAuth 2.1 is not a ratified RFC.** As of this writing it's an active IETF Internet-Draft (`draft-ietf-oauth-v2-1-15`, published March 2026, Standards Track, expiring September 2026) — still being revised by the OAuth working group. Treat "OAuth 2.1" as a moving target: pin any reference to a specific draft number, expect wording and section numbers to shift before it's finalized, and don't be surprised when a library or spec (including MCP's own authorization spec, below) cites an older draft revision than the one currently posted.
:::

## The MCP authorization model

`docs/04-model-context-protocol-mcp.md` covers MCP's transports and primitives but stops short of authorization — this is where that thread picks up. MCP's authorization spec designates roles borrowed straight from OAuth: a protected **MCP server acts as an OAuth 2.1 resource server** (it accepts bearer tokens and serves protected requests, but doesn't authenticate users or issue tokens itself), the **MCP client acts as the OAuth client**, and a separate **authorization server** — which may or may not be operated by the same team as the MCP server — handles login and token issuance.

Two mechanisms make this work without every client having to be pre-configured with server details:

- **Protected Resource Metadata (RFC 9728).** An MCP server publishes a metadata document (conventionally at `/.well-known/oauth-protected-resource`) listing which authorization server(s) issue valid tokens for it. A client that gets a `401` learns where to go next from the `WWW-Authenticate` header's `resource_metadata` field — no manual configuration needed.
- **Resource Indicators (RFC 8707).** This is the single most job-relevant mechanism in this doc, so get it precisely right. Classic OAuth had no standard way for a client to tell the authorization server *which* resource server a token was for — so a token issued during one authorization flow could, in principle, be replayed against a completely different API that trusted the same authorization server. RFC 8707 fixes this with a `resource` parameter, sent in both the authorization request and the token request, carrying the canonical URI of the target server (e.g. `https://mcp.example.com/mcp`). The authorization server uses it to **audience-restrict** the token it issues — bind it to that one resource — so a token minted for MCP server A is worthless if presented to MCP server B. MCP's spec makes this parameter mandatory: clients **MUST** send it on every request, and MCP servers **MUST** validate that a presented token's audience actually names them before accepting it.

```mermaid
sequenceDiagram
    participant U as User
    participant C as MCP Client (Host)
    participant M as MCP Server (Resource Server)
    participant A as Authorization Server

    C->>M: MCP request, no token
    M-->>C: 401 + WWW-Authenticate: resource_metadata URL
    C->>M: GET Protected Resource Metadata
    M-->>C: authorization_servers: [A]
    C->>A: GET AS metadata (discovery)
    A-->>C: authorization + token endpoints

    Note over C: obtain client_id<br/>(Client ID Metadata Document, pre-registered, or DCR)
    Note over C: generate PKCE code_verifier / code_challenge
    C->>U: open browser: authorize?code_challenge&resource=https://mcp.example.com
    U->>A: log in, approve
    A-->>C: redirect with authorization code + iss

    Note over C: validate iss against recorded issuer (RFC 9207)
    C->>A: POST /token: code + code_verifier + resource=https://mcp.example.com
    A-->>C: access_token (audience-restricted to mcp.example.com)

    C->>M: MCP request, Authorization: Bearer <token>
    Note over M: validate signature, aud == self, exp not passed
    M-->>C: MCP response
```

Note what STDIO-transport MCP servers do instead: the spec explicitly says they **SHOULD NOT** implement this OAuth flow at all, and should pull credentials from the local environment (an env var, a config file) — the flow above is specifically for MCP servers reachable over HTTP, where "who is calling over the network" is a real question.

## Client registration

Before any of the flow above can start, an MCP client needs a `client_id` — some way for the authorization server to know which client is asking. MCP supports three ways to get one, and the current spec reshuffles which one is preferred:

- **Client ID Metadata Documents (CIMD)** — the new default for the common MCP case where client and server have no prior relationship. The client's `client_id` *is* an HTTPS URL (e.g. `https://app.example.com/oauth/client-metadata.json`) pointing to a JSON document the client hosts itself, containing at minimum `client_id`, `client_name`, and `redirect_uris`. The authorization server fetches that URL on demand, checks the document's `client_id` matches the URL exactly, and validates the redirect URI against what's listed — no separate registration call, no client secret to provision. Because the identifier is a self-hosted URL rather than something the authorization server issued, it's portable: the same `client_id` works unchanged against any authorization server that supports CIMD.
- **Pre-registration** — a `client_id` (and credentials, if confidential) agreed out-of-band ahead of time: hardcoded into the client, or entered by a user through a config UI. A natural fit when client and server already have an existing relationship.
- **Dynamic Client Registration (DCR, RFC 7591)** — the client `POST`s its metadata to a `/register` endpoint and gets back a freshly issued `client_id`. As of the current MCP spec, **DCR is deprecated in favor of Client ID Metadata Documents** and retained only for backwards compatibility with authorization servers that don't yet support CIMD. A client still using DCR against an OpenID-Connect-capable authorization server must also declare an `application_type` (`"native"` for CLI/desktop/localhost clients, `"web"` otherwise) — omitting it defaults to `"web"` under OIDC and can get a native client's own redirect URI rejected.

Whichever mechanism issues the credentials, they aren't portable across authorization servers by default: MCP requires clients to key any pre-registered or DCR-obtained `client_id`/secret by the issuing authorization server's `issuer` identifier, never reuse those credentials against a different authorization server, and re-register if the authorization server changes. CIMD sidesteps this problem entirely — since the identifier is a URL the client controls and hosts itself, no re-registration is ever needed when the authorization server changes, which is the main practical reason it's now preferred over DCR.

## Tokens: JWTs and validation

Most OAuth access tokens in practice are **JWTs (JSON Web Tokens, RFC 7519)** — a compact, three-part structure: a base64url-encoded header, a base64url-encoded payload of claims, and a signature, joined with dots (`header.payload.signature`). The header names the signing algorithm and a key ID (`kid`); the payload carries claims like `sub` (subject — who this token is about), `iss` (issuer — who minted it), `aud` (audience — who it's valid for), `exp` (expiry), and whatever scopes or roles the issuer wants to attach.

**Signature verification via JWKS.** Rather than every resource server sharing a static secret with the authorization server (which doesn't scale and can't be rotated cleanly), the authorization server publishes a **JWKS** — a JSON Web Key Set — at a well-known URL, containing its current public signing keys. A resource server fetches (and caches, with rotation in mind) this key set, picks the key matching the token's `kid`, and verifies the signature against it. This is what makes tokens self-contained: no network call back to the issuer is needed to check a signature, only an occasional refresh of the JWKS.

```python
# Minimal token validation for an MCP server / API acting as an OAuth resource server
import jwt  # PyJWT
from jwt import PyJWKClient

jwks_client = PyJWKClient("https://auth.example.com/.well-known/jwks.json")

def validate_token(token: str) -> dict:
    signing_key = jwks_client.get_signing_key_from_jwt(token)
    claims = jwt.decode(
        token,
        signing_key.key,
        algorithms=["RS256"],
        audience="https://mcp.example.com",   # RFC 8707: reject tokens not minted for us
        issuer="https://auth.example.com",    # reject tokens from an untrusted issuer
    )
    return claims
```

Two claims are where most real-world validation bugs live:

::: danger
**Skipping `aud` validation** means your server accepts any token signed by an issuer it trusts, regardless of which resource that token was actually minted for. Combined with no resource-indicator support, this is exactly the token-replay gap RFC 8707 closes — a token stolen from (or legitimately issued to) one service becomes usable against yours. **Skipping `iss` validation** means your server can't tell a token minted by your organization's authorization server from one minted by any other authorization server the signing library happens to trust — dangerous the moment you support more than one identity provider or trust a shared JWKS endpoint. Always check both; libraries generally require you to pass expected values explicitly rather than inferring them.
:::

**Lifetimes.** Access tokens are deliberately short-lived — minutes to roughly an hour — so a leaked one has a small blast radius. Refresh tokens live much longer (hours to weeks) and are exchanged for new access tokens without re-prompting the user; MCP's spec requires clients to keep refresh tokens confidential in storage and transit, and servers are free to rotate a refresh token on each use to limit replay if one leaks.

## Machine-to-machine authentication

Not every caller is a human sitting behind a browser. Two patterns cover service-to-service and agent-to-tool-server auth where there's no user to redirect:

**Client credentials grant.** A service authenticates directly with its own `client_id` and `client_secret` against the authorization server's token endpoint and receives an access token scoped to itself, with no authorization-code step and no PKCE (there's no browser redirect to protect). This is the right shape when the caller *is* the identity — a backend job, a scheduled agent run, one internal service calling another.

```bash
curl -X POST https://auth.example.com/token \
  -d grant_type=client_credentials \
  -d client_id=triage-agent \
  -d client_secret="$TRIAGE_AGENT_SECRET" \
  -d resource=https://mcp.example.com
```

**Workload identity.** The problem with the snippet above is `$TRIAGE_AGENT_SECRET` itself: a long-lived static secret sitting in an environment variable or secrets file, valid until someone rotates it, and a prime target for exfiltration. Workload identity replaces that static secret with a **platform-issued, short-lived credential tied to the identity of the running compute itself** — a Kubernetes pod's service account, a cloud VM's attached identity, a CI job's OIDC token. The platform attests "this specific pod/job/function is who it claims to be" and mints a token valid for minutes, which the workload then exchanges (via federation) for an access token at the actual target service. No secret is provisioned, stored, or rotated by a human at any point — the credential's validity is tied to the compute's own lifecycle, and it simply stops being mintable once that compute is gone. This is the mechanism, not a specific vendor's implementation of it; every major cloud and Kubernetes itself expose some form of it (service account token projection, instance metadata identity, OIDC federation for CI).

## Secrets handling for AI systems

Everything that isn't a per-request token — database passwords, third-party API keys, signing keys — belongs in a **secrets manager**: a centralized, access-controlled, audit-logged store that a service authenticates against (ideally via its own workload identity, not another static credential) to fetch secrets at runtime.

**Injection at runtime, not baked into the image.** A secret passed as a Docker build argument or `COPY`'d into an image gets embedded in an image layer permanently — anyone who can pull that image (from a registry, a compromised CI cache, a misconfigured public repo) has it, and deleting it from a later layer doesn't remove it from history. The alternative is to inject secrets only at container start, as environment variables or mounted files sourced from the secrets manager, so the image itself contains no material worth stealing. `docs/foundations/F07-containers-and-deployment.md` covers the container-configuration mechanics this relies on; this doc owns the *why* and the *what*.

**Rotation.** Because secrets manager access is itself authenticated, rotating a secret is a one-place change — update it in the manager, and every service that fetches it at startup (or on a refresh interval, for long-running processes) picks up the new value without a code change. This is what makes short-lived credentials practical at all: a secret with a 24-hour TTL is only viable if fetching the current value is cheap and automatic.

**The AI-specific failure mode.** Traditional secrets hygiene (don't commit to git, don't log it) misses three leak paths that are specific to LLM systems:

- A secret interpolated into a **system prompt or tool description** so the model can "use" it — the model may echo it back in a response, and the full prompt (secret included) gets sent to a model provider and often persisted in a request log.
- A secret captured in a **trace or observability span** — agent frameworks routinely log full request/response payloads for debugging, and if a tool call's arguments or environment happened to contain a credential, it's now sitting in a tracing backend, possibly a third-party SaaS tool with its own retention and access policy.
- A secret pulled into an **eval or fine-tuning dataset** — test fixtures built from real production traffic, or a "few-shot examples" file assembled by hand, can carry a real key that then gets committed to a repo or shipped to a third-party evaluation platform as training/test data.

Treat prompts, traces, and eval datasets as untrusted egress paths for secrets, exactly like logs — scan them, and never construct a prompt or fixture by interpolating a live credential directly into text the model will see or a file that leaves your infrastructure.

## The confused-deputy problem

A **confused deputy** is a privileged actor tricked — or simply defaulting — into using its own broader authority to perform an action on behalf of a less-privileged caller. Agent systems are a natural home for this because the pattern is structural, not a bug: an agent typically holds one set of credentials (a service account, an API key, a database connection) and uses that *same* credential for every user's request, regardless of what that specific user is actually authorized to do.

Concretely: an agent's tool server holds a database credential with read/write access because *some* of its tools need write access. A request comes in from a user who should only have read access to their own records. If the agent doesn't separately track and enforce per-user authorization, every tool call runs with the agent's full write privilege — the deputy (the agent) is confused about whose authority it's exercising. Nothing about the credential itself is compromised; the privilege boundary was just never drawn per-caller.

The general mitigation is **not to let the deputy act on its own broad credential when a narrower one is available.** OAuth Token Exchange (RFC 8693) formalizes this: instead of a downstream call running as "the agent," the agent exchanges its own credential plus context about the original caller for a new, narrower token scoped to that caller's actual permissions, and uses *that* for the downstream call. Resource indicators (above) reinforce this by making sure whatever token is used can't be silently replayed somewhere it wasn't scoped for. This doc covers the credential-scoping mechanism; what an agent is allowed to *do* once it holds a given credential — and how to contain the damage if it's tricked by untrusted content into misusing it — belongs to `docs/10-running-agents-safely.md`.

## Where this shows up in the handbook

- `docs/04-model-context-protocol-mcp.md` — MCP's transports and primitives; this doc supplies the OAuth layer MCP's own authorization spec is built on.
- `docs/08-system-and-data-architecture-patterns.md` — API-first design and managed agent platforms, several of which (per that chapter) ship built-in identity/gateway components implementing the patterns described here.
- `docs/10-running-agents-safely.md` — sandboxing, trust boundaries, and prompt-injection defense: what an agent may *do* with the credentials this doc explains how to issue and scope.
- `docs/foundations/F07-containers-and-deployment.md` — runtime secret injection into a running container, as opposed to the secrets-manager pattern this doc covers.

## Sources & further reading

- [Authorization — Model Context Protocol specification (2026-07-28)](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) — the current MCP authorization spec: resource-server role, discovery, and the full flow.
- [The OAuth 2.1 Authorization Framework (draft-ietf-oauth-v2-1-15)](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-15) — the active IETF Internet-Draft consolidating OAuth 2.0 best practices.
- [RFC 8707 — Resource Indicators for OAuth 2.0](https://datatracker.ietf.org/doc/html/rfc8707) — the `resource` parameter and audience-restriction mechanism MCP mandates.
- [RFC 9728 — OAuth 2.0 Protected Resource Metadata](https://datatracker.ietf.org/doc/html/rfc9728) — how a resource server (like an MCP server) advertises its authorization server.
- [RFC 7519 — JSON Web Token (JWT)](https://datatracker.ietf.org/doc/html/rfc7519) — the token format, including the `aud` and `iss` claims.
- [RFC 7636 — Proof Key for Code Exchange (PKCE)](https://datatracker.ietf.org/doc/html/rfc7636) — the mechanism OAuth 2.1 requires for every authorization-code flow.
- [Client Registration — Model Context Protocol specification (2026-07-28)](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration) — Client ID Metadata Documents, pre-registration, deprecated Dynamic Client Registration, and the authorization-server credential-binding rule.
- [RFC 9207 — OAuth 2.0 Authorization Server Issuer Identification](https://datatracker.ietf.org/doc/html/rfc9207) — the `iss` parameter and the mix-up attack it defends against.

## Hands-on project idea

Take the "team knowledge base" MCP server from `docs/04-model-context-protocol-mcp.md`'s hands-on project (or build a small stand-in) and put it behind real OAuth. Stand up an authorization server using any OAuth-compliant open-source identity provider, register the MCP server as a protected resource, and implement: the `/.well-known/oauth-protected-resource` metadata endpoint, a `401` challenge with the correct `WWW-Authenticate` header, and token validation in the server that checks signature (via JWKS), `aud`, `iss`, and `exp` — reject a token missing any of these and confirm the rejection with a token deliberately minted for a *different* resource. Then add a client-credentials-authenticated internal caller for one tool, and write down, in a paragraph, exactly where in your implementation a confused-deputy bug could creep in if you added a second user later.
