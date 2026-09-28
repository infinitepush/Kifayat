# PROJECT_MEMORY.md
# Kifayat — Long-Term Engineering Memory

This file records durable decisions, discoveries, and lessons. Never delete old entries.
If a decision changes, mark old as `Status: Superseded` and create a new one.

---

## Decision: SQLite over PostgreSQL

Date: 2026-09-27
Status: Active

Decision:
Use Prisma + SQLite as the database layer.

Reason:
A live demo must never depend on a database connection working on stage. SQLite is
a file on disk — zero external setup, zero connection failures, trivially portable.
The query volume is also very low (one write per user request).

Alternatives considered:
- PostgreSQL: correct for production, but requires a running server or a cloud connection.
- Turso (SQLite over libsql): interesting, but adds an external dependency.

Impact:
DATABASE_URL=file:./dev.db in .env. No connection pool needed.

---

## Decision: Exclude Ollama/local models from main demo path

Date: 2026-09-27
Status: Active

Decision:
Do NOT integrate Ollama or any local-model runner in the web demo path.

Reason:
The THRIFT reference project (our architecture inspiration) actually disabled their
Tier 1 local model for their own hackathon submission (SKIP_TIER_1 = true in their
config.py). This is real-world confirmation that local models are a demo liability:
cold-start latency, GPU requirements, VRAM OOM errors, model download size.

The free-tier fallback for MVP is a hosted OSS model via Groq/Fireworks free tier.
Ollama integration is an explicitly documented future enhancement.

Alternatives considered:
- Ollama via subprocess: ruled out, too fragile on stage.
- @xenova/transformers for generation: this library IS used, but only for tiny
  embedding inference (all-MiniLM-L6-v2), not for text generation.

Impact:
Tier 3 = Groq free-tier model (e.g. llama-3.1-8b-instant), not local Ollama.

---

## Decision: Groq as primary provider for Tier 1 and Tier 3

Date: 2026-09-27
Status: Active (Updated Models 2026-09-28)

Decision:
Use Groq API for Tier 1 (cheap/fast), Tier 3 (free fallback), and Naive baseline fallback.

Active Models (2026):
- Tier 1 & Tier 3: `openai/gpt-oss-20b` (fast/cheap)
- Naive Baseline: `openai/gpt-oss-120b` (strong model)

Reason:
- Groq retired Llama 3.1 models in 2026.
- `openai/gpt-oss-20b` is fast, cheap ($0.075 input / $0.30 output per MTokens).
- `openai/gpt-oss-120b` is a heavy reasoning baseline ($0.15 input / $0.60 output per MTokens).

Impact:
GROQ_API_KEY environment variable required for Tier 1, Tier 3, and Naive fallback.

---

## Discovery: Week 1 Validation & Debugging Audit

Date: 2026-09-28
Status: Active

Findings from Audit:
1. **"100% token savings with 0% cost savings"**:
   Occurred when the naive baseline path failed (e.g. rate limit error or missing import), returning 0 output tokens and 0 cost. The Tier 0 local heuristic consumed 0 tokens. Comparing 0 tokens to 0 tokens produced 100% token savings, while $0 cost vs $0 cost produced 0% cost savings.
   *Fix*: When naive baseline fails (`isNaiveFailed`), mark `degraded = true`, set savings to 0%, and do NOT write corrupt rows to aggregate stats.

2. **Outdated Model Pricing Keys**:
   `app/api/compare/route.ts` hardcoded decommissioned `"llama-3.1-8b-instant"` in `TIER_MODELS`, causing `estimateCostUsd` to look up wrong pricing.
   *Fix*: Synced `TIER_MODELS` to `"openai/gpt-oss-20b"`.

3. **Reasoning Token Accounting (`<thought>`)**:
   `openai/gpt-oss-20b` is a reasoning model emitting `<thought>...</thought>` tokens. `postProcessAnswer` strips thinking tags for user display, while `tokensOut` accounting subtracts `completion_tokens_details.reasoning_tokens` overhead.

4. **Aggregate Stats Poisoning**:
   `prisma.queryRun.aggregate` averaged all DB rows including degraded/failed runs.
   *Fix*: Added `where: { degraded: false }` filter to aggregate query.

---

## Decision: Dual scoring system

Date: 2026-09-27
Status: Active

Decision:
Two separate scores, not one:

1. Internal routing confidence — heuristic (hedge phrases, refusal phrases,
   length/format checks). Drives cascade escalation. Never shown to the user as
   an "accuracy" claim. Code comments must be explicit about this.

2. Quality-preservation score — cosine similarity between the embedding of the
   optimized answer and the embedding of the naive (unoptimized) baseline answer
   for the same prompt. Computed with @xenova/transformers + all-MiniLM-L6-v2
   running locally in Node. This is the score shown on the dashboard.

Reason:
Conflating them is intellectually dishonest. The routing confidence is an
engineering signal, not a validated accuracy measure. The quality-preservation
score is a real comparison. A faculty judge who asks "how did you validate this?"
gets a defensible answer: cosine similarity against a strong-model reference.

Impact:
Both scores stored separately in the QueryRun database model.
Dashboard shows quality-preservation score only (with explanation tooltip).

---

## Decision: Vanilla CSS (no Tailwind) for styling

Date: 2026-09-27
Status: Active

Decision:
Use vanilla CSS for all styling. No Tailwind.

Reason:
Project plan spec and technology guidance specifies vanilla CSS. Also avoids
JIT build complexity in Next.js App Router.

Impact:
All styles in app/globals.css and component-level .module.css files.

---

## Environment Variables Required

```
GROQ_API_KEY=           # Tier 1 and Tier 3; required
OPENAI_API_KEY=         # Optional pooled Tier 2 key
DATABASE_URL=file:./dev.db
```

BYOK injected at request time via headers:
- X-BYOK-Key: <user's api key>
- X-BYOK-BaseURL: <optional base URL override, defaults to OpenAI>

NEVER store actual key values in this file or any repository file.

---

## Development Commands

```bash
npm run dev        # Start dev server (port 3000)
npm run build      # Production build
npx prisma migrate dev  # Apply schema changes
npx prisma studio  # Browse database
npm run eval       # Run benchmark eval script (scripts/eval.ts)
npx tsx scripts/test_validation.ts # Run validation unit tests
```
