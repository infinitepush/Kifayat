# CHECKPOINT 003 — Week 1 Validation & Debugging Pass

## Date
2026-09-28

## Session Objective
Perform a thorough Week 1 validation/debugging pass before starting Week 2. Investigate all suspicious metrics, verify token/cost accounting, embedding scoring, routing cascade behavior, fix discovered bugs, write regression tests, and ensure dashboard data integrity.

---

## 14-Point Architectural Verification

1. **Naive Token Calculation**: Derived from `usage.prompt_tokens` and `usage.completion_tokens` (minus internal `reasoning_tokens` if present). Fallback to `estimateTokens(prompt)` when usage metadata is missing.
2. **Optimized Token Calculation**: Sum of `tierResult.tokensIn` and `tierResult.tokensOut` across all subtasks. Tier 0 consumes 0 tokens.
3. **Token Savings %**: Calculated as `((naiveTokens - optimizedTokens) / naiveTokens) * 100`. Now safely returns `0%` if naive baseline failed (`isNaiveFailed`).
4. **Cost Savings %**: Calculated as `((naiveCost - optimizedCost) / naiveCost) * 100` using `estimateCostUsd`. Now safely returns `0%` if naive baseline failed.
5. **Zero-Cost / Zero-Token Artifacts**: Fixed. Previously, if the naive baseline path failed (returning 0 tokens/cost), Tier 0 local evaluation produced `100% token savings` with `0% cost savings`. Now marked as `degraded: true` with zero savings.
6. **Naive Baseline Model**: `openai/gpt-oss-120b` via Groq (when no `OPENAI_API_KEY` is present).
7. **Optimized Model Path**:
   - Tier 0: Local AST (`mathjs`) & exact-match cache ($0)
   - Tier 1: `openai/gpt-oss-20b` via Groq
   - Tier 2: `gpt-4o-mini` (when BYOK key or pooled OpenAI key provided)
   - Tier 3: `openai/gpt-oss-20b` via Groq (free fallback)
8. **Tier 3 Execution**: Intended behavior. Hard intents (`code`, `reasoning`) intentionally skip Tier 1 to avoid wasting round-trips. On standard installations without an OpenAI key, requests land on Tier 3. UI label updated from `Tier 3 · Fallback` (red) to `Tier 3 · Standard` (violet) for non-degraded runs.
9. **Embedding Generation**: Generated from complete answers using `@xenova/transformers` (`all-MiniLM-L6-v2` dense 384-d embeddings). Single-word/numeric containment shortcuts evaluate to `1.0`.
10. **Cosine Similarity Normalization**: Cosine similarity is clamped to `[0.0, 1.0]` and displayed as a percentage (`88.1%`).
11. **Quality Score Escalation**: Quality score is NOT used for routing; it is only computed after response generation for visualization and database tracking.
12. **Confidence Threshold**: `CONFIDENCE_THRESHOLD = 0.65` in `cascade.ts`; `REGEX_CONFIDENCE_THRESHOLD = 0.75` in `classifier.ts`.
13. **Routing vs Quality Score**: Routing is driven by internal `scoreRoutingConfidence` (hedge/refusal/format/length heuristics). Quality score is purely for visual validation.
14. **Dashboard Aggregate Averages**: Updated `app/api/runs/route.ts` with `where: { degraded: false }` filter so failed runs do not corrupt aggregate averages.

---

## Bugs Discovered & Fixed

1. **Missing `postProcessAnswer` Import in `pipeline.ts`**
   - *Symptom*: Naive baseline threw `ReferenceError: postProcessAnswer is not defined`, returning `"Failed to get naive baseline response."` with 0 output tokens.
   - *Fix*: Imported `postProcessAnswer` in `lib/engine/pipeline.ts`.

2. **Outdated `TIER_MODELS` Mapping in `app/api/compare/route.ts`**
   - *Symptom*: Cost calculation used decommissioned `"llama-3.1-8b-instant"` pricing instead of active `"openai/gpt-oss-20b"`.
   - *Fix*: Synced `TIER_MODELS` mapping in `compare/route.ts`.

3. **Aggregate Stats Poisoning**
   - *Symptom*: Failed naive baseline runs wrote negative raw token savings (`-381%`, `-1200%`) into `QueryRun` table, polluting `prisma.queryRun.aggregate` averages.
   - *Fix*: Filtered `where: { degraded: false }` in `app/api/runs/route.ts` and sanitized `isNaiveFailed` handling in `compare/route.ts`.

4. **Tier 0 Natural Language Arithmetic Parsing**
   - *Symptom*: Prompts like `"Calculate the square root of 2025."` missed Tier 0 due to leading `"the "`.
   - *Fix*: Enhanced `tryArithmeticEval` in `cascade.ts` to strip `"the "` and parse `"square root of N"` to `sqrt(N)`.

---

## Validation Test Suite

Created unit test suite [`scripts/test_validation.ts`](file:///c:/Users/LENOVO/Desktop/Kifayat/scripts/test_validation.ts):
- Test 1: Model pricing key validity across all model keys
- Test 2: Tier 0 natural language arithmetic evaluation (`sqrt(2025)` $\rightarrow$ 45, 0 tokens)
- Test 3: Quality Scorer containment shortcut (1.0 quality)
- Test 4: Quality Scorer exact match shortcut (1.0 quality)

All 4 validation tests pass cleanly (`npx tsx scripts/test_validation.ts`).
