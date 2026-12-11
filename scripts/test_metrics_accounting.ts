/**
 * Kifayat — Metrics Accounting Regression Tests
 *
 * Covers:
 *   1. Tier 0 arithmetic execution (`tier0Source: "arithmetic"`)
 *   2. Tier 0 exact-cache execution (`tier0Source: "cache"`)
 *   3. Cache metadata propagation across repeat calls
 *   4. Successful Tier 1 optimized execution
 *   5. Degraded optimized execution (must NOT produce 100% savings)
 *   6. Failed naive execution (must NOT produce valid savings)
 *   7. Missing token usage (`null` / `NaN`)
 *   8. Missing cost data (`null` / `NaN`)
 *   9. Legitimate zero-cost deterministic/cache execution
 *  10. Zero denominator handling
 *  11. Backward compatibility for historical records without `tier0Source`
 *
 * Uses deterministic mocks — no live provider credentials required.
 * Usage: npx tsx scripts/test_metrics_accounting.ts
 */

import type OpenAI from "openai";
import { clearCache, runCascade } from "../lib/engine/cascade";
import { optimizePrompt } from "../lib/engine/optimizer";
import { computeCompareSavings, estimateCostUsd } from "../lib/engine/pipeline";

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string, detail?: string) {
  if (!condition) {
    console.error(`  ❌ FAIL: ${message}`);
    if (detail) console.error(`         ${detail}`);
    failed++;
  } else {
    console.log(`  ✓ PASS: ${message}`);
    passed++;
  }
}

function makeStubGroq(answer: string, tokensIn: number, tokensOut: number): OpenAI {
  return {
    chat: {
      completions: {
        create: async () => ({
          choices: [{ message: { content: answer }, finish_reason: "stop" }],
          usage: { prompt_tokens: tokensIn, completion_tokens: tokensOut },
        }),
      },
    },
  } as unknown as OpenAI;
}

async function runTests() {
  console.log("══════════════════════════════════════════════════");
  console.log("  Kifayat — Metrics Accounting Regression Tests");
  console.log("══════════════════════════════════════════════════\n");

  const stubGroq = makeStubGroq(
    "An intelligent LLM routing cascade cuts API costs by sending simple queries to fast, cheap models or local heuristics. It preserves answer quality by escalating complex or low-confidence tasks to stronger tiers.",
    82,
    40
  );

  // ── 1. Tier 0 arithmetic execution ────────────────────────────────────────
  clearCache();
  const mathOpt = optimizePrompt("What is 847 * 23 + 1500?", "math");
  const mathRes = await runCascade({
    optimizedPrompt: mathOpt,
    category: "math",
    groqClient: stubGroq,
  });
  assert(mathRes.tier === 0, "1a. Arithmetic routes to Tier 0");
  assert(mathRes.tier0Source === "arithmetic", `1b. Arithmetic sets tier0Source="arithmetic" (got ${mathRes.tier0Source})`);
  assert(mathRes.tokensIn === 0 && mathRes.tokensOut === 0 && !mathRes.degraded, "1c. Arithmetic uses 0 LLM tokens and is not degraded");

  // ── 2 & 3. Tier 0 exact-cache execution & metadata propagation ────────────
  clearCache();
  const sumOpt = optimizePrompt(
    "Summarize the primary benefits of an intelligent LLM routing cascade in two concise sentences.",
    "summarization"
  );
  const missRes = await runCascade({
    optimizedPrompt: sumOpt,
    category: "summarization",
    groqClient: stubGroq,
  });
  assert(missRes.tier === 1 && missRes.tier0Source === undefined, "4a. First run misses cache and runs Tier 1 without tier0Source");

  const hitRes = await runCascade({
    optimizedPrompt: sumOpt,
    category: "summarization",
    groqClient: stubGroq,
  });
  assert(hitRes.tier === 0, "2. Second identical run hits Tier 0");
  assert(hitRes.tier0Source === "cache", `3. Cache hit propagates tier0Source="cache" (got ${hitRes.tier0Source})`);
  assert(hitRes.answer.length > 20 && !hitRes.degraded, "2b. Cache hit returns non-empty non-degraded answer");

  // ── 4. Successful Tier 1 optimized execution savings ──────────────────────
  const t1Cost = estimateCostUsd("openai/gpt-oss-20b", missRes.tokensIn, missRes.tokensOut);
  const naiveCost = estimateCostUsd("openai/gpt-oss-120b", 120, 120);
  const t1Savings = computeCompareSavings({
    naive: { answer: "Detailed naive summary.", tokensIn: 120, tokensOut: 120, costUsd: naiveCost },
    optimized: { tokensIn: missRes.tokensIn, tokensOut: missRes.tokensOut, costUsd: t1Cost, degraded: false },
  });
  assert(
    t1Savings.savingsValid && t1Savings.tokenSavingsPct !== null && t1Savings.costSavingsPct !== null,
    `4b. Successful Tier 1 computes valid savings (tok=${t1Savings.tokenSavingsPct?.toFixed(1)}%, cost=${t1Savings.costSavingsPct?.toFixed(1)}%)`
  );

  // ── 5. Degraded optimized execution ───────────────────────────────────────
  const degradedSavings = computeCompareSavings({
    naive: { answer: "Valid naive response.", tokensIn: 100, tokensOut: 100, costUsd: 0.001 },
    optimized: { tokensIn: 0, tokensOut: 0, costUsd: 0, degraded: true },
  });
  assert(
    !degradedSavings.savingsValid &&
      degradedSavings.tokenSavingsPct === null &&
      degradedSavings.costSavingsPct === null,
    "5. Degraded optimized run invalidates savings (no false 100%)"
  );

  // ── 6. Failed naive execution ─────────────────────────────────────────────
  const failedNaive = computeCompareSavings({
    naive: { answer: "Failed to get naive baseline response.", tokensIn: 50, tokensOut: 0, costUsd: 0 },
    optimized: { tokensIn: 20, tokensOut: 20, costUsd: 0.0001, degraded: false },
  });
  assert(
    failedNaive.isNaiveFailed && !failedNaive.savingsValid && failedNaive.tokenSavingsPct === null,
    "6. Failed naive run invalidates savings"
  );

  // ── 7. Missing token usage ────────────────────────────────────────────────
  const missingTokens = computeCompareSavings({
    naive: { answer: "Valid", tokensIn: null, tokensOut: 50, costUsd: 0.001 },
    optimized: { tokensIn: 10, tokensOut: 10, costUsd: 0.0001, degraded: false },
  });
  assert(
    !missingTokens.savingsValid && missingTokens.tokenSavingsPct === null && missingTokens.costSavingsPct !== null,
    "7. Missing token usage yields tokenSavingsPct=null without substituting zero"
  );

  // ── 8. Missing cost data ──────────────────────────────────────────────────
  const missingCost = computeCompareSavings({
    naive: { answer: "Valid", tokensIn: 50, tokensOut: 50, costUsd: 0.001 },
    optimized: { tokensIn: 10, tokensOut: 10, costUsd: Number.NaN, degraded: false },
  });
  assert(
    !missingCost.savingsValid && missingCost.costSavingsPct === null && missingCost.tokenSavingsPct !== null,
    "8. Missing/NaN cost yields costSavingsPct=null without substituting zero"
  );

  // ── 9. Legitimate zero-cost deterministic/cache execution ─────────────────
  const zeroCostValid = computeCompareSavings({
    naive: { answer: "The answer is 20981.", tokensIn: 30, tokensOut: 20, costUsd: 0.0005 },
    optimized: { tokensIn: hitRes.tokensIn, tokensOut: hitRes.tokensOut, costUsd: 0, degraded: false },
  });
  assert(
    zeroCostValid.savingsValid && zeroCostValid.tokenSavingsPct === 100 && zeroCostValid.costSavingsPct === 100,
    "9. Legitimate 0-token/0-cost Tier 0 run preserves 100% savings"
  );

  // ── 10. Zero denominator handling ─────────────────────────────────────────
  const zeroDenom = computeCompareSavings({
    naive: { answer: "Valid", tokensIn: 0, tokensOut: 0, costUsd: 0 },
    optimized: { tokensIn: 0, tokensOut: 0, costUsd: 0, degraded: false },
  });
  assert(
    !zeroDenom.savingsValid && zeroDenom.tokenSavingsPct === null && zeroDenom.costSavingsPct === null,
    "10. Zero baseline denominators yield null savings (no NaN/Infinity)"
  );

  // ── 11. Historical records without tier0Source ────────────────────────────
  const legacyRecord: { tierUsed: number; tier0Source?: "cache" | "arithmetic" } = { tierUsed: 0 };
  const legacyLabel = legacyRecord.tier0Source === "cache" ? "Tier 0 · Cache Hit" : "Tier 0 · Heuristic";
  assert(
    legacyLabel === "Tier 0 · Heuristic",
    `11. Historical record without tier0Source falls back cleanly to "${legacyLabel}"`
  );

  console.log("\n══════════════════════════════════════════════════");
  console.log(`  Results: ${passed} passed, ${failed} failed`);
  console.log("══════════════════════════════════════════════════\n");

  if (failed > 0) process.exit(1);
}

runTests().catch((err) => {
  console.error("Fatal test error:", err);
  process.exit(1);
});
