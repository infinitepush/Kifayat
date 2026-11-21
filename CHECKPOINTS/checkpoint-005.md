# Kifayat — Code Intent Empty-Answer Bug: Root Cause, Fix & Regression Tests
## Checkpoint 005

**Created**: 2026-09-28  
**Phase**: Week 2 → Week 3 (blocking bug fix)  
**Severity**: Critical — silent incorrect optimization reporting

---

## Bug Report Summary

A detailed coding prompt produced this result:
- `intentCategory`: code
- `tierUsed`: 3 (Fallback)
- `optimizedOutput`: EMPTY (stored as `""` in DB)
- `optimizedTokensOut`: 2
- `qualityPreservation`: 0%
- `degraded`: **false** ← the core failure
- `costSavingsPct` reported as positive despite zero useful output

The system silently accepted an empty answer as a successful optimization.

---

## Root Cause Analysis

### Q1–Q6: max_tokens assignment

| Level | Value | Correct? |
|-------|-------|----------|
| `INTENT_MAX_TOKENS["code"]` (optimizer.ts) | 1024 | ✅ Correct |
| Tier 1 `maxTokens` sent | 1024 | ✅ Correct |
| Tier 2 `maxTokens` sent | 1024 | ✅ Correct |
| Tier 3 formula: `Math.min(maxTokens * 2, 1024)` | `Math.min(2048, 1024) = 1024` | ✅ Correct |

**The output token budget for code was never the problem.**

### Q7–Q8: max_tokens vs max_completion_tokens

`max_tokens` is the correct parameter for Groq's OpenAI-compatible API. No rename issue found.

### Q9–Q11: Raw vs processed response — the actual bug

The model DID return content. However, `postProcessAnswer` pattern:
```ts
/^(here is|here's) (the |a |your )(answer|response|solution|code|...)[^:]*:\s*/i
```
stripped the entire raw response when the model returned **only a preamble** (e.g. `"Here is the code:"`) with no code fence following it — either because:
- The model's response was cut before generating the code body (a model-quality failure), OR
- The model's output was truncated mid-preamble and matched the stripping pattern

**Result**: `answer = ""` after `postProcessAnswer`.

### Q12: After post-processing

`answer = ""` (empty string, 0 chars, `estimateTokens("") = 0`)

### Q13: finish_reason

Not logged in old code. **Bug fix now logs `finish_reason` in the empty-answer error path.**

### Q14: Length limit

Diagnostic test confirmed: for a comparable detailed code prompt, `finish_reason = "stop"` and raw content = 1130 chars. The failing run was likely a transient model quality issue (preamble-only response), not a max_tokens truncation.

### Q15: The critical silent failure

The `degraded` flag was only set in the `catch` block (API exceptions). An empty post-processed answer returned by a successful HTTP 200 response was **silently treated as a valid result** with `degraded: false`.

### Q16–Q17: Why Tier 3?

`code` and `reasoning` are "hard intents" — they skip Tier 1 entirely (cascade.ts:277). The cascade goes: `Tier 0 → Tier 2 → Tier 3`. Since no BYOK or pooled OPENAI_API_KEY is configured, Tier 2 is skipped, and Tier 3 is used directly as the fallback.

### Q18: routingConfidence 0.0%

`scoreRoutingConfidence("", "code")` — with an empty answer, no format signals are detected → `confidence = 0`. This was returned correctly, but did NOT cause `degraded = true` (it should have, but didn't).

### Q19: degraded flag

**Incorrectly `false`**. The run should have been `degraded: true` because the optimized answer was empty. The old code only set `degraded: true` in the exception catch block.

### Q20: Database contents

The database stored `optimizedAnswer = ""` (the empty post-processed result). This is why the UI showed "EMPTY" — it was reading real data, not a display bug.

---

## Bugs Fixed

### Bug 1 (Critical): Empty post-processed answer not marked degraded

**File**: `lib/engine/cascade.ts` — `callModel()` function

**Before**: `degraded` only set in catch block (API exception). Empty answer from successful HTTP 200 returned as `degraded: false`.

**After**: Added empty-answer guard immediately after `postProcessAnswer()`:
```ts
if (!answer.trim()) {
  console.error(`[cascade] Tier ${tierNum} post-processed answer is empty.`,
    `raw length=${rawAnswer.length}, ...`);
  return { answer: "", ..., degraded: true };
}
```
Any empty post-processed response is now immediately returned as `degraded: true` with a server log entry that includes the raw content preview and `finish_reason` for debugging.

### Bug 2 (Medium): reasoning_tokens subtraction could produce near-zero tokensOut

**File**: `lib/engine/cascade.ts` — `callModel()`, **also** `lib/engine/pipeline.ts` — `runNaivePipeline()`

**Before**: 
```ts
const reasoningTokens = (response.usage as any)?.completion_tokens_details?.reasoning_tokens ?? 0;
const tokensOut = Math.max(estimateTokens(answer), rawTokensOut - reasoningTokens);
```
If `reasoning_tokens` returned a garbage large value (e.g. for a non-reasoning model returning malformed usage data), `rawTokensOut - reasoningTokens` could be 1 or 2, making `tokensOut` appear absurdly small.

**After**:
```ts
const reasoningTokens = Math.min(
  (response.usage as any)?.completion_tokens_details?.reasoning_tokens ?? 0,
  Math.max(0, rawTokensOut - 1)  // never subtract more than (rawTokensOut - 1)
);
```
The clamp ensures `reasoningTokens ≤ rawTokensOut - 1`, so `rawTokensOut - reasoningTokens ≥ 1` always.

### Bug 3 (Minor): Degraded answer was non-empty string

**File**: `lib/engine/cascade.ts` — catch block

**Before**: Catch block returned `answer: "I was unable to process this request. Please try again."` — a non-empty string for a failed run.

**After**: Catch block returns `answer: ""` — consistent with the empty-answer guard. The UI/scorer already handles empty answers correctly (quality = 0.0).

---

## Intended Output Token Budgets

| Intent | max_tokens | Tier 3 budget | Rationale |
|--------|-----------|---------------|-----------|
| math | 256 | 512 (capped at 1024) | Single number or short expression |
| code | 1024 | 1024 | Function body needs space |
| summarization | 512 | 1024 | 3 bullets or 80 words |
| sentiment | 256 | 512 | Single word (Positive/Negative/Neutral) |
| factual | 256 | 512 | 1–3 sentences |
| creative | 512 | 1024 | Haiku or short piece |
| reasoning | 768 | 1024 | Step-by-step with conclusion |
| extraction | 512 | 1024 | JSON array or bullets |
| translation | 768 | 1024 | Mirror source length |
| general | 512 | 1024 | Concise answer |

These are **conservative caps**, not targets. The model may use fewer tokens for short prompts.

---

## Regression Tests Added

File: `scripts/test_code_regression.ts` (`npm run test:regression`)

**Group 1** — Static token budget checks (no API call):
- `code` max_tokens ≥ 512 ✅
- `code` max_tokens ≤ 4096 ✅
- Tier 3 fallback budget for code ≥ 512 ✅

**Group 2** — postProcessAnswer preserves valid code:
- Raw code-fence preserved (> 50 chars after processing) ✅
- Preamble `"Here is the code:"` stripped, code fence kept ✅
- Preamble+code → result non-empty ✅
- Preamble-only → result correctly empty ✅ (this is the bug trigger)

**Group 3** — Quality scorer for empty answers:
- Empty optimized answer → quality 0.0 ✅
- Whitespace-only answer → quality 0.0 ✅

**Group 4** — Live detailed code prompt:
- Non-empty response (708 chars) ✅
- Not degraded ✅
- Output tokens reasonable (186, not 2) ✅
- Quality vs known-good answer > 0% (87.9%) ✅

**Group 5** — Live simple code prompt:
- Non-empty response (117 chars) ✅
- Output tokens within budget (45 of 1024) ✅
- Not degraded ✅

**Result: 16/16 passed**

---

## Files Changed

| File | Change |
|------|--------|
| `lib/engine/cascade.ts` | Empty-answer guard; reasoning_tokens clamp; degraded answer = `""` |
| `lib/engine/pipeline.ts` | reasoning_tokens clamp in naive pipeline |
| `scripts/test_code_regression.ts` | New — 16-test regression suite |
| `scripts/diagnose_code.ts` | New — diagnostic tool for future debugging |
| `package.json` | Added `test:validate` and `test:regression` scripts |

---

## Tests Run

| Test | Result |
|------|--------|
| `npm run test:validate` | ✅ 4/4 PASSED |
| `npm run test:regression` | ✅ 16/16 PASSED |
| `npm run build` | ✅ PASSED (TypeScript clean) |

---

## Known Remaining Issues

1. The failing run in the user's database remains in history with `degraded=false` and empty `optimizedAnswer`. This is **historical data corruption** — it cannot be retroactively fixed without a DB migration. The dashboard aggregate stats already exclude degraded runs, but this run is not marked degraded. Future runs will be correctly marked. If needed, a one-time DB cleanup script can update old runs where `optimizedAnswer = ''` to `degraded = true`.

2. `finish_reason` is not stored in the database. It is now logged to the server console when an empty-answer is detected, but not queryable from the UI. This is acceptable for MVP.

---

## What Remains for Week 3

Per `PROJECT_CONTEXT.md` (unchanged):

1. Free-tier OSS fallback verification
2. Graceful degradation end-to-end test
3. Benchmark eval polish (per-category savings breakdown)
4. Tier usage breakdown in dashboard
5. Headline metrics finalization
6. README documentation polish
