# Kifayat — Debug Session Reconstruction & Compound Bug Fix
## Checkpoint 006

**Created**: 2026-09-28  
**Phase**: Week 2 → Week 3 (blocking bug fix — second investigation)  
**Triggered by**: Interrupted debug session + new anomalous behavior (naive=2, optimized=1024 tokens)

---

## Situation at Session Start

Previous agent session was interrupted mid-fix. Two different anomalous DB states observed:

**State A** (pre-fix, historical): `optimized out=2, degraded=false, quality=0%`  
**State B** (post-partial-fix): `naive out=2, optimized out=1024, degraded=true, quality=0%`

Both states were present in DB simultaneously. The fix introduced by the previous session corrected Bug A but introduced Bug B.

---

## Step 1: Repository State Audit

### Git Status
- **Branch**: main, 1 commit ahead of origin
- **All changes are UNCOMMITTED** (unstaged working tree modifications)
- Last commit: `02c9e07` — "fix: week 1 validation pass fixes..."
- All Week 2 work (page.tsx, globals.css, runs/route.ts, export route) exists as uncommitted changes

### Files Modified by Previous Agent Session (13 files)

| File | Category | Action |
|------|----------|--------|
| `lib/engine/cascade.ts` | Engine | KEEP + FIX |
| `lib/engine/pipeline.ts` | Engine | KEEP + FIX |
| `lib/engine/confidence.ts` | Engine | KEEP |
| `lib/engine/decomposer.ts` | Engine | KEEP |
| `app/page.tsx` | UI | KEEP |
| `app/globals.css` | UI | KEEP |
| `app/api/runs/route.ts` | API | KEEP |
| `tsconfig.json` | Config | KEEP |
| `package.json` | Config | KEEP |
| `CURRENT_STATE.md` | Docs | KEEP |
| `PROJECT_MEMORY.md` | Docs | KEEP |
| `benchmark-results.json` | Data | KEEP |
| `next-env.d.ts` | Generated | KEEP |

### Untracked Files Added by Previous Session

| File | Action |
|------|--------|
| `CHECKPOINTS/checkpoint-004.md` | KEEP |
| `CHECKPOINTS/checkpoint-005.md` | SUPERSEDED by this checkpoint |
| `app/api/runs/export/` | KEEP |
| `scripts/diagnose_code.ts` | KEEP |
| `scripts/test_code_regression.ts` | REWRITTEN (v2) |
| `scripts/test_fallback.ts` | KEEP (Week 3 work-in-progress) |

---

## Step 2: Complete Root Cause Analysis

### Database Evidence

DB record at 05:23:25Z (State B — post-partial-fix):
```
category: code | tier: 3 | degraded: true
routing confidence: 0 | quality: 0
naive  in/out: 243 / 2  | answer len: 0
optim  in/out: 318 / 1024 | answer len: 0
```

DB record at 16:06:47Z (most recent):
```
category: code | tier: 3 | degraded: true
routing confidence: 0.75 | quality: 0
naive  in/out: 243 / 2 | answer len: 0
optim  in/out: 318 / 293 | answer len: 1135
```

### Bug A (Original — State A): Empty optimized answer marked successful

**Root cause**: `callModel()` in `cascade.ts` only set `degraded: true` in the exception catch block. A successful HTTP 200 response that, after `postProcessAnswer()`, yielded an empty string was silently returned as `degraded: false`.

**How it manifested**:
1. Model returned something like `"Here is the code:"` (preamble only, no code fence)
2. `postProcessAnswer` pattern `/^(here is|here's)...\s*/i` stripped it to `""`
3. `degraded = false`, `answer = ""`, `tokensOut = Math.max(0, 2) = 2`
4. Dashboard showed: 0% quality, 2 output tokens, empty response, but NOT marked degraded

**Fix (previous session, correct)**: Added empty-answer guard after `postProcessAnswer()` — if `!answer.trim()`, return `degraded: true`.

### Bug B (Introduced by Previous Fix): Empty-answer guard leaked raw completion_tokens as tokensOut

**Root cause**: The empty-answer guard returned:
```ts
tokensOut: response.usage?.completion_tokens ?? 0,  // BUG
```
When the model hit `max_tokens: 1024` (e.g., generating 1024 tokens of content that all got stripped), `completion_tokens = 1024`. The guard stored `tokensOut: 1024` — creating the "1024 optimized output tokens" anomaly.

The user received **zero useful output tokens**. The correct value is `0`.

**How it manifested**:
1. Optimized model generated 1024 tokens (hit the cap)
2. All content happened to match preamble patterns → `answer = ""`
3. Empty-answer guard fired but used raw `completion_tokens = 1024` as `tokensOut`
4. Dashboard showed: degraded=true, optimized output=1024 tokens, $0.331 cost

**Fix (this session)**: Changed empty-answer guard to return `tokensOut: 0` with a comment explaining why.

### Naive Pipeline Empty Answer

**Root cause**: `openai/gpt-oss-120b` via Groq (the naive fallback model when no OPENAI_API_KEY) returned a near-empty or whitespace-only response. `postProcessAnswer(rawAnswer, "general")` reduced it to `""`. The naive pipeline had no empty-answer guard — it returned `answer: ""` which was detected by `isNaiveFailed` only via `!naiveResult.answer`.

The `isNaiveFailed` check in compare route (`!naiveResult.answer || naiveResult.answer.includes("Failed")`) correctly detected empty naive answer as a failure, setting `qualityPreservation = 0`. However, the naive pipeline was not logging this as an error, and it stored `tokensOut = estimateTokens("") = 0` which `Math.max(0, 2) = 2` (from reasoning_tokens clamp).

**Fix (this session)**: Added empty-answer guard to `runNaivePipeline` — when naive answer is empty after post-processing, returns the sentinel `"Failed to get naive baseline response."` string so the compare route's `isNaiveFailed` detection works cleanly and the failure is logged.

---

## Files Changed by This Session

| File | What Changed |
|------|-------------|
| `lib/engine/cascade.ts` | Fixed `tokensOut: response.usage?.completion_tokens → 0` in empty-answer guard; added `completion_tokens` to error log |
| `lib/engine/pipeline.ts` | Added empty-answer guard to naive pipeline (with logging); returns failure sentinel string |
| `scripts/test_code_regression.ts` | Rewritten as v2 — tests both Bug A and Bug B invariants explicitly |

### Previous Session Changes Classification

| File | Classification | Reason |
|------|---------------|--------|
| `cascade.ts` | KEEP + MODIFIED | Empty-answer guard was correct concept, wrong `tokensOut` value |
| `pipeline.ts` | KEEP + MODIFIED | reasoning_tokens clamp was correct; empty-answer guard added |
| `confidence.ts` | KEEP | Regex flag fix — correct, non-breaking |
| `decomposer.ts` | KEEP | Regex flag fix — correct, non-breaking |
| `tsconfig.json` | KEEP | ES2018 target — harmless, doesn't affect Next.js build |
| `package.json` | KEEP | Added test scripts — correct |

---

## Invariants Established (Must Never Be Violated)

1. `answer = "" AND degraded = false` — **impossible after fix** (guard fires)
2. `answer = "" AND tokensOut > 0` — **impossible after fix** (guard returns tokensOut=0)
3. `answer = "I was unable..." AND quality > 0` — impossible (scorer returns 0.0 for sentinel)
4. Empty naive answer → `isNaiveFailed = true` → `quality = 0`, `isDegraded = true`

---

## Test Results

| Test | Result |
|------|--------|
| `npm run test:validate` | ✅ 4/4 PASSED |
| `npm run test:regression` | ✅ 38/38 PASSED |
| `npm run build` | ✅ PASSED — TypeScript clean, all 6 routes emitted |
| `npm run eval` | Pending (Week 3) |

---

## Known Limitations (Unchanged from checkpoint-005)

1. Historical DB records with `degraded=false, optimizedAnswer=""` remain. They predate the fix.
2. `finish_reason` is logged to console but not stored in DB.
3. Groq free-tier Groq rate limits can cause intermittent empty responses — the fix ensures they are correctly marked degraded rather than appearing as successful optimizations.

---

## What Remains for Week 3

Per `PROJECT_CONTEXT.md` original roadmap (unchanged):

1. Free-tier OSS fallback verification (test_fallback.ts started, needs completion)
2. Graceful degradation end-to-end test
3. Benchmark eval polish (per-category savings, degraded exclusion)
4. Tier usage breakdown in dashboard
5. Headline metrics finalization
6. README documentation polish

NOT to be added (unchanged):
- Semantic caching, dynamic pricing, Ollama, multi-turn compression, budget monitoring
