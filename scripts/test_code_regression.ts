/**
 * Kifayat — Code Intent Regression Tests (v2)
 *
 * Verifies the specific failure modes found during the Week 2 → Week 3 boundary:
 *
 * FAILURE A (original): Optimized pipeline returned empty answer but was marked
 *   successful (degraded=false). The "2 optimized output tokens" anomaly.
 *
 * FAILURE B (previous fix introduced): Empty-answer guard returned
 *   tokensOut: response.usage?.completion_tokens (could be 1024 when model hits
 *   max_tokens cap), creating a false "1024 optimized output tokens" anomaly.
 *
 * This test verifies both are fixed:
 *   - A detailed CODE prompt → non-empty optimized response OR degraded=true
 *   - When degraded, tokensOut is 0 (not the max_tokens cap)
 *   - Quality scorer returns 0.0 for empty answers (never silently succeeds)
 *   - Simple code prompt: non-empty response within budget
 *   - postProcessAnswer: preserves code fences, correctly strips preamble-only
 *
 * Usage: npm run test:regression
 */

import * as fs from "fs";
import * as path from "path";

// Load .env.local
const envPath = path.join(process.cwd(), ".env.local");
if (fs.existsSync(envPath)) {
  const envContent = fs.readFileSync(envPath, "utf-8");
  for (const line of envContent.split("\n")) {
    const t = line.trim();
    if (t && !t.startsWith("#")) {
      const [key, ...rest] = t.split("=");
      if (key && rest.length > 0)
        process.env[key.trim()] = rest.join("=").trim().replace(/^["']|["']$/g, "");
    }
  }
}

import { runOptimizedPipeline } from "../lib/engine/pipeline";
import { computeQualityPreservation } from "../lib/engine/scorer";
import { INTENT_MAX_TOKENS, postProcessAnswer } from "../lib/engine/optimizer";
import type { IntentCategory } from "../lib/engine/types";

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

async function main() {
  console.log("══════════════════════════════════════════════════");
  console.log("  Kifayat — Code Intent Regression Tests (v2)");
  console.log("══════════════════════════════════════════════════\n");

  if (!process.env.GROQ_API_KEY) {
    console.error("ERROR: GROQ_API_KEY not set.");
    process.exit(1);
  }

  // ─── Group 1: Static token budget ──────────────────────────────────────────

  console.log("Group 1: Static token budget (no API)");
  console.log("────────────────────────────────────────");

  const cats: IntentCategory[] = ["math", "code", "reasoning", "summarization", "sentiment", "factual", "creative", "general"];
  for (const cat of cats) {
    assert(INTENT_MAX_TOKENS[cat] >= 64, `${cat}: maxTokens >= 64`);
    assert(INTENT_MAX_TOKENS[cat] <= 4096, `${cat}: maxTokens <= 4096`);
  }
  assert(INTENT_MAX_TOKENS["code"] >= 512, `code: maxTokens >= 512 (got ${INTENT_MAX_TOKENS["code"]})`);

  const tier3CodeBudget = Math.min(INTENT_MAX_TOKENS["code"] * 2, 1024);
  assert(tier3CodeBudget >= 512, `code: Tier 3 budget >= 512 (got ${tier3CodeBudget})`);

  console.log();

  // ─── Group 2: postProcessAnswer preserves valid responses ─────────────────

  console.log("Group 2: postProcessAnswer behavior");
  console.log("────────────────────────────────────────");

  // Must preserve
  const preserved = [
    { raw: "```python\ndef f(): pass\n```", cat: "code" as IntentCategory, min: 10 },
    { raw: "Positive", cat: "sentiment" as IntentCategory, min: 1 },
    { raw: "42", cat: "math" as IntentCategory, min: 1 },
    { raw: "Step 1: Set up vars.\nConclusion: Yes.", cat: "reasoning" as IntentCategory, min: 10 },
  ];
  for (const { raw, cat, min } of preserved) {
    const out = postProcessAnswer(raw, cat);
    assert(out.trim().length >= min, `postProcessAnswer preserves "${raw.slice(0, 25)}" (${cat})`, `got: ${JSON.stringify(out)}`);
  }

  // Preamble + code: keeps the code
  const preambleCode = "Here is the code:\n\n```python\ndef is_prime(n):\n    return n > 1\n```";
  const processed = postProcessAnswer(preambleCode, "code");
  assert(processed.includes("```python"), "preamble+code: code fence survives stripping");
  assert(processed.trim().length > 20, "preamble+code: result is non-trivial");

  // Preamble ONLY → empty (this is the trigger for the empty-answer guard)
  const preambleOnly = "Here is the code:";
  const stripped = postProcessAnswer(preambleOnly, "code");
  assert(!stripped.trim(), "preamble-only → empty (guard should fire)", `got: ${JSON.stringify(stripped)}`);

  console.log();

  // ─── Group 3: Quality scorer — empty inputs ────────────────────────────────

  console.log("Group 3: Quality scorer edge cases (no API)");
  console.log("────────────────────────────────────────────");

  assert(await computeQualityPreservation("", "valid answer") === 0.0, "empty optimized → quality 0.0");
  assert(await computeQualityPreservation("valid", "") === 0.0, "empty naive → quality 0.0");
  assert(await computeQualityPreservation("", "") === 0.0, "both empty → quality 0.0");
  assert(await computeQualityPreservation("  \n ", "valid") === 0.0, "whitespace optimized → quality 0.0");
  assert(await computeQualityPreservation("hello", "hello") === 1.0, "exact match → quality 1.0");
  assert(await computeQualityPreservation("45", "The answer is 45") === 1.0, "containment → quality 1.0");

  console.log();

  // ─── Group 4: Live — detailed code prompt ─────────────────────────────────

  console.log("Group 4: Live API — detailed code prompt");
  console.log("──────────────────────────────────────────");
  console.log("  (This may take ~10s)\n");

  const DETAILED_CODE = `Write a Python function that implements binary search on a sorted list.
The function should:
- Accept a sorted list and a target value
- Return the index if found, -1 if not found
- Use iterative approach
- Include a docstring
- Handle edge cases (empty list, single element)`;

  const result = await runOptimizedPipeline(DETAILED_CODE);
  console.log(`  [tier=${result.tierUsed}, category=${result.intentCategory}, degraded=${result.degraded}]`);
  console.log(`  [answer len=${result.answer.trim().length}, tokensOut=${result.totalTokensOut}]`);
  console.log();

  // Core invariants — these must hold regardless of whether degraded or not
  assert(
    result.answer.trim().length > 0 || result.degraded,
    "Non-empty answer OR degraded=true (never empty + not-degraded)",
    `answer len=${result.answer.trim().length}, degraded=${result.degraded}`
  );

  // FAILURE B check: tokensOut must never be equal to max_tokens cap when empty
  if (result.answer.trim().length === 0) {
    assert(
      result.totalTokensOut === 0,
      `Empty answer: tokensOut must be 0, not the max_tokens cap (got ${result.totalTokensOut})`,
      "This catches the 'tokensOut: completion_tokens' bug from the previous fix"
    );
    assert(
      result.degraded,
      "Empty answer: degraded must be true"
    );
  }

  // If we got a good answer, verify it's a real response
  if (result.answer.trim().length > 0) {
    assert(
      result.answer.trim().length > 50,
      `Non-empty answer has substance (> 50 chars, got ${result.answer.trim().length})`,
      `preview: ${JSON.stringify(result.answer.trim().slice(0, 80))}`
    );
    assert(
      result.totalTokensOut >= 5,
      `Non-empty answer: tokensOut >= 5 (got ${result.totalTokensOut})`
    );
    // Quality vs a known-good answer
    const knownGood = "def binary_search(arr, target):\n    left, right = 0, len(arr) - 1\n    while left <= right:\n        mid = (left + right) // 2\n        if arr[mid] == target: return mid\n        elif arr[mid] < target: left = mid + 1\n        else: right = mid - 1\n    return -1";
    const quality = await computeQualityPreservation(result.answer, knownGood);
    assert(quality > 0.0, `Non-empty answer quality vs known-good > 0% (got ${(quality*100).toFixed(1)}%)`);
  }

  console.log();

  // ─── Group 5: Live — simple code prompt ───────────────────────────────────

  console.log("Group 5: Live API — simple code prompt");
  console.log("──────────────────────────────────────────");
  console.log("  (This may take ~5s)\n");

  await new Promise(r => setTimeout(r, 2000)); // pace requests

  const SIMPLE_CODE = "Write a Python function to check if a number is even.";
  const result2 = await runOptimizedPipeline(SIMPLE_CODE);
  console.log(`  [tier=${result2.tierUsed}, category=${result2.intentCategory}, degraded=${result2.degraded}]`);
  console.log(`  [answer len=${result2.answer.trim().length}, tokensOut=${result2.totalTokensOut}]`);
  console.log();

  assert(
    result2.answer.trim().length > 0 || result2.degraded,
    "Simple code: non-empty answer OR degraded=true"
  );
  if (result2.answer.trim().length > 0) {
    assert(result2.totalTokensOut <= INTENT_MAX_TOKENS["code"], `Simple code tokensOut within budget`);
    assert(!result2.degraded, "Simple code: not degraded");
  }

  // ─── Group 6: Live — Critical Transfer Hub exact prompt ─────────────────

  console.log("Group 6: Live API — Critical Transfer Hub exact prompt");
  console.log("──────────────────────────────────────────────────────────");
  console.log("  (This may take ~10s)\n");

  await new Promise(r => setTimeout(r, 2000)); // pace requests

  const EXACT_CRITICAL_HUB_PROMPT = `A global shipping company is building an automated drone delivery network. The network consists of N distribution centers (nodes) connected by M one-way flight paths (directed edges). Each flight path has a specific travel time in minutes. To ensure the network is robust, the company wants to identify "Critical Transfer Hubs." A distribution center X is considered a Critical Transfer Hub if it meets both of the following conditions: Reachability: A drone can start at X and successfully reach every other distribution center in the network through a sequence of flight paths. Bottleneck Efficiency: If distribution center X is completely shut down for maintenance (removing it and all its incoming/outgoing flight paths), the shortest travel time between at least one pair of other centers increases, or they become completely disconnected. Your task is to write a function that finds all Critical Transfer Hubs in the network.`;

  const result3 = await runOptimizedPipeline(EXACT_CRITICAL_HUB_PROMPT);
  console.log(`  [tier=${result3.tierUsed}, category=${result3.intentCategory}, degraded=${result3.degraded}]`);
  console.log(`  [answer len=${result3.answer.trim().length}, tokensOut=${result3.totalTokensOut}]`);
  console.log();

  assert(
    result3.answer.trim().length > 0 && !result3.degraded,
    "Critical Transfer Hub exact prompt: non-empty answer & not degraded"
  );
  assert(
    result3.totalTokensOut >= 50,
    `Critical Transfer Hub exact prompt: tokensOut >= 50 (got ${result3.totalTokensOut})`
  );

  console.log();
  console.log("══════════════════════════════════════════════════");
  console.log(`  Results: ${passed} passed, ${failed} failed`);
  console.log("══════════════════════════════════════════════════\n");

  if (failed > 0) process.exit(1);
}

main().catch(err => { console.error("Fatal:", err); process.exit(1); });
