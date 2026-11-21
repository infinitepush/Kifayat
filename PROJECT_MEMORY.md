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

---

## Discovery: Week 2 Closure — Build Errors & Fixes

Date: 2026-09-28
Status: Active

Bugs found during `npm run build` and fixed:

1. **TS18047: `ctx.parsed.y` possibly null** (`app/page.tsx`)
   Chart.js tooltip callback's `ctx.parsed.y` type allows `null`.
   Fix: added `?? 0` fallback: `(ctx.parsed.y ?? 0).toFixed(1)`.

2. **TS1501: regex `s` flag requires ES2018+ target** (`decomposer.ts:25`)
   The NUMBERED_ITEM_RE used `/gs` flags. The `s` (dotAll) flag requires
   ES2018+ but tsconfig target was ES2017.
   Fix: replaced `/gs` with `/g` and `.+?` with `[\s\S]+?`.

3. **TS1501: regex `s`/`m` flags require ES2018+ target** (`confidence.ts:74`)
   The extraction case used `/\[.*\]|\{.*\}|^[-•*]\s/ms`.
   Fix: split into two tests: `/\[.*\]|\{[\s\S]*?\}/` and `/^[-•*]\s/m.test(answer.split('\n')[0])`.

Note: `tsconfig.json` target was changed to ES2018 as well, but Next.js TypeScript
checking overrides the target internally. The actual fix was in the regex patterns.

---

## Decision: Inspector Tier Path Accuracy for Hard Intents

Date: 2026-09-28
Status: Active

Decision:
The Run Inspector tier path is reconstructed from `tierUsed` + `intentCategory`,
not stored directly in the database.

For hard intents (`code`, `reasoning`), the cascade explicitly skips Tier 1
(cascade.ts:277: `if (!isHardIntent)`).
So `tierUsed=2` for a code prompt means: `Tier 0 → Tier 2` (not `Tier 0 → Tier 1 → Tier 2`).

Fix applied: RunInspector component checks `run.intentCategory` to determine
if Tier 1 was skipped when computing the displayed tier path.

Technical debt: This could be made exact by storing the actual tier path
array in the database, but this adds schema complexity for a cosmetic display.
Deferred to future enhancement.

---

## Decision: Aggregate Stats Are Global, Not Category-Filtered

Date: 2026-09-28
Status: Active

Decision:
The dashboard aggregate stats (avg token savings, avg cost savings, avg quality)
are computed over ALL non-degraded runs — they do NOT filter by the current
category filter dropdown selection.

Reason:
These are headline KPIs for the demo, not analytics for a specific subset.
Filtering them by category would confuse visitors who see different headline
numbers depending on what filter is selected.

Impact:
If you filter the run history to only see "math" runs, the aggregate stats bar
still shows global averages. This is intentional.

---

## Discovery: Compound Bug — Empty Answer + Token Accounting (CRITICAL)

Date: 2026-09-28
Status: Active (Fixed in checkpoint-006)

### The Pattern

Two related bugs appeared together and must be understood as a unit:

**Bug A**: Empty post-processed answer marked as successful (degraded=false)

In `callModel()` (cascade.ts), `degraded` was only set in the exception catch block.
A model that responded HTTP 200 but returned only a preamble string (e.g. "Here is the code:")
would be stripped by `postProcessAnswer()` to `""`. The code then returned `degraded: false`
with an empty answer. This created: 0% quality, fake token savings, wrong dashboard metrics.

**Bug B**: Empty-answer guard leaking raw completion_tokens as tokensOut

When Bug A was fixed by adding an empty-answer guard, the guard was written as:
```ts
return { answer: "", tokensOut: response.usage?.completion_tokens ?? 0, degraded: true };
```
This is WRONG. When the model hit max_tokens (e.g. 1024) generating content that all got
stripped, `completion_tokens = 1024` was stored as `tokensOut`. This created the "1024
optimized output tokens" anomaly — the user received 0 useful tokens but the DB recorded 1024.

**Correct fix for the guard**:
```ts
return { answer: "", tokensOut: 0, degraded: true };
```
The user received ZERO useful output tokens. Always return 0, never the raw API value.

### Rule for Future Agents

1. Any `callModel()` result with empty post-processed answer MUST return `degraded: true`.
2. An empty-answer result MUST return `tokensOut: 0`, NOT `response.usage?.completion_tokens`.
3. The naive pipeline also needs the empty-answer guard — it falls through to `isNaiveFailed`
   detection in the compare route, but logging the failure is important.
4. The `isNaiveFailed` detection relies on `naiveResult.answer` being either empty or
   containing "Failed to get naive baseline". Never change this sentinel string.
5. Do NOT solve empty-answer issues by increasing max_tokens — find why the content is
   being stripped and fix postProcessAnswer or the model behavior.

### Where to Look If This Recurs

- `lib/engine/cascade.ts` → `callModel()` → empty-answer guard (lines ~217-238)
- `lib/engine/pipeline.ts` → `runNaivePipeline()` → empty-answer guard
- `lib/engine/optimizer.ts` → `PREAMBLE_PATTERNS` → check for over-aggressive stripping
- Server console logs: `[cascade] Tier N post-processed answer is empty.` lines
- DB: runs with `optimizedAnswer = ''` AND `degraded = false` are historical corruption

---

## Decision: Naive Pipeline Uses "general" Category for postProcessAnswer

Date: 2026-09-28
Status: Active

Decision:
`runNaivePipeline()` calls `postProcessAnswer(rawAnswer, "general")` regardless of the
actual intent category of the prompt.

Reason:
The naive pipeline is an unoptimized baseline — it has no system prompt and no intent-specific
instructions. Using the "general" category in postProcessAnswer is consistent with the plain
user → model call that the naive pipeline represents. Using the actual category (e.g. "code")
would be incorrect because the naive model wasn't told to return code-fence format.

Impact:
The "general" PREAMBLE_PATTERNS still strip common filler. If the naive model returns
only a preamble (without the actual answer), the naive pipeline's empty-answer guard fires
and returns the "Failed to get naive baseline response." sentinel string.

