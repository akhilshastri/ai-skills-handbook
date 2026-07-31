# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this repository is

A static Markdown documentation series — no application code, no build/lint/test tooling. It's a how-to handbook for an intermediate-to-advanced developer ramping up on the skill set behind a specific "Agentic AI Engineer" job posting (core AI concepts, agentic frameworks, ML libraries, MCP, LLM app dev, API design, SW engineering practices, and system/data architecture).

## Structure

- `README.md` — index: job-requirement → chapter map, suggested reading order (with a Mermaid diagram), and a chapter stats table (diagram/source counts). Update this whenever a chapter is added, renamed, or its counts change.
- `docs/NN-slug.md` — the chapters themselves, numbered `01`–`08` in reading order.
- `plan/NN-plan-name.md` — the plan(s) behind each documentation initiative (per the user's global working agreement: synthesize a plan with task list and open questions before/alongside execution, save under `plan/`).

## Chapter authoring conventions

Every file in `docs/` follows the same shape — match it for any new or edited chapter:

1. **Overview** — one paragraph: what the topic is and why it matters for the role.
2. **"What you'll be able to do after this chapter"** — a concrete, skills-based bullet list.
3. **Intermediate → Advanced progressive sections** — explanations assume an experienced developer new to *this specific* topic (don't explain general programming concepts); include short code snippets where relevant.
4. **At least one Mermaid diagram** (` ```mermaid ` fenced block) — flowchart, sequence diagram, or architecture diagram illustrating the concept. Validate syntax (e.g. avoid bare-hyphenated subgraph IDs like `subgraph Code-first` — use `subgraph CodeFirst["Code-first"]` instead).
5. **"Sources & further reading"** — 6–12 links. Every link must be verified via WebSearch/WebFetch, never guessed — official docs first, 1–2 reputable blog posts/papers otherwise. Format: `- [Title](URL) — one-line description`.
6. **"Hands-on project idea"** — one concrete mini-project to practice the chapter.

## Working notes

- This space moves fast: framework versions, API details, and cloud agent-platform names (AWS/Google/Azure) change frequently. Re-verify any version-specific claim against live sources before trusting or extending it — don't rely on prior session context or training data for currency.
- This directory is not currently a git repo, so there's no version history for these docs.
