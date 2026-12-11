/**
 * Kifayat — Complexity-Aware Cascade Routing Tests (Task 13)
 *
 * Tests all 12 required routing scenarios using deterministic mock provider clients.
 * Usage: npx tsx scripts/test_complexity_routing.ts
 */

import type OpenAI from "openai";
import { clearCache, runCascade } from "../lib/engine/cascade";
import { estimateComplexity } from "../lib/engine/complexity";
import { optimizePrompt } from "../lib/engine/optimizer";
import { computeCompareSavings } from "../lib/engine/pipeline";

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

function makeStubClient(answer: string, tokensIn = 40, tokensOut = 60): {
  client: OpenAI;
  calls: () => number;
} {
  let count = 0;
  const client = {
    chat: {
      completions: {
        create: async () => {
          count++;
          return {
            choices: [{ message: { content: answer }, finish_reason: "stop" }],
            usage: { prompt_tokens: tokensIn, completion_tokens: tokensOut },
          };
        },
      },
    },
  } as unknown as OpenAI;
  return { client, calls: () => count };
}

function makeFailingClient(): OpenAI {
  return {
    chat: {
      completions: {
        create: async () => {
          throw new Error("SIMULATED_PROVIDER_FAILURE");
        },
      },
    },
  } as unknown as OpenAI;
}

const GOOD_CODE =
  "```java\npublic static String reverse(String s) {\n  return new StringBuilder(s).reverse().toString();\n}\n```";
const GOOD_TEXT =
  "Step 1: Compare both options carefully across latency and cost. Conclusion: Use the simpler option for small workloads.";

async function runTests() {
  console.log("══════════════════════════════════════════════════");
  console.log("  Kifayat — Complexity Routing Tests");
  console.log("══════════════════════════════════════════════════\n");

  // 1. Low-complexity code -> Tier 1
  clearCache();
  const groq1 = makeStubClient(GOOD_CODE);
  const tier2_1 = makeStubClient(GOOD_CODE);
  const p1 = "Write a Java function to reverse a string.";
  const c1 = estimateComplexity(p1, { intent: "code" });
  const res1 = await runCascade({
    optimizedPrompt: optimizePrompt(p1, "code"),
    category: "code",
    complexity: c1,
    groqClient: groq1.client,
    tier2Client: tier2_1.client,
  });
  assert(
    res1.tier === 1 && groq1.calls() === 1 && tier2_1.calls() === 0,
    `1. Low-complexity code routes to Tier 1 (tier=${res1.tier}, reason=${res1.routingReason})`
  );

  // 2. Low-complexity reasoning -> Tier 1
  clearCache();
  const groq2 = makeStubClient(GOOD_TEXT);
  const tier2_2 = makeStubClient(GOOD_TEXT);
  const p2 = "Give one advantage and one disadvantage of working from home.";
  const c2 = estimateComplexity(p2, { intent: "reasoning" });
  const res2 = await runCascade({
    optimizedPrompt: optimizePrompt(p2, "reasoning"),
    category: "reasoning",
    complexity: c2,
    groqClient: groq2.client,
    tier2Client: tier2_2.client,
  });
  assert(
    res2.tier === 1 && groq2.calls() === 1 && tier2_2.calls() === 0,
    `2. Low-complexity reasoning routes to Tier 1 (tier=${res2.tier})`
  );

  // 3. High-complexity task prefers Tier 2 when credentials exist
  clearCache();
  const groq3 = makeStubClient(GOOD_CODE);
  const tier2_3 = makeStubClient(GOOD_CODE);
  const p3 = "Design a distributed transaction processing system with fault tolerance, retry mechanisms, and consistency guarantees.";
  const c3 = estimateComplexity(p3, { intent: "code" });
  const res3 = await runCascade({
    optimizedPrompt: optimizePrompt(p3, "code"),
    category: "code",
    complexity: c3,
    groqClient: groq3.client,
    tier2Client: tier2_3.client,
  });
  assert(
    res3.tier === 2 && tier2_3.calls() === 1 && groq3.calls() === 0 && res3.selectedModel === "gpt-4o-mini",
    `3. High-complexity routes directly to Tier 2 (tier=${res3.tier}, model=${res3.selectedModel})`
  );

  // 4. High-complexity falls back to Tier 3 without Tier 2 credentials
  clearCache();
  const groq4 = makeStubClient(GOOD_CODE);
  const res4 = await runCascade({
    optimizedPrompt: optimizePrompt(p3, "code"),
    category: "code",
    complexity: c3,
    groqClient: groq4.client,
  });
  assert(
    res4.tier === 3 && groq4.calls() === 1 && res4.selectedModel === "openai/gpt-oss-20b",
    `4. High-complexity falls back to Tier 3 when no Tier 2 key (tier=${res4.tier}, model=${res4.selectedModel})`
  );

  // 5. Tier 2 failure falls back to Tier 3
  clearCache();
  const groq5 = makeStubClient(GOOD_CODE);
  const res5 = await runCascade({
    optimizedPrompt: optimizePrompt(p3, "code"),
    category: "code",
    complexity: c3,
    groqClient: groq5.client,
    tier2Client: makeFailingClient(),
  });
  assert(
    res5.tier === 3 && groq5.calls() === 1 && !res5.degraded,
    `5. Tier 2 failure falls back cleanly to Tier 3 (reason=${res5.routingReason})`
  );

  // 6. Medium-complexity policy: code/reasoning skip T1, factual/summarization try T1
  clearCache();
  const groq6a = makeStubClient(GOOD_CODE);
  const tier2_6a = makeStubClient(GOOD_CODE);
  const p6a = "Implement a binary search tree in Java with insert, search, and in-order traversal.";
  const c6a = estimateComplexity(p6a, { intent: "code" });
  const res6a = await runCascade({
    optimizedPrompt: optimizePrompt(p6a, "code"),
    category: "code",
    complexity: c6a,
    groqClient: groq6a.client,
    tier2Client: tier2_6a.client,
  });
  assert(
    c6a.level === "medium" && res6a.tier === 2,
    `6a. Medium code skips Tier 1 -> Tier 2 (level=${c6a.level}, tier=${res6a.tier})`
  );

  clearCache();
  const groq6b = makeStubClient(GOOD_TEXT);
  const tier2_6b = makeStubClient(GOOD_TEXT);
  const p6b = "Summarize the key differences between Keynesian and Monetarist economic theories and compare their assumptions.";
  const c6b = estimateComplexity(p6b, { intent: "summarization" });
  const res6b = await runCascade({
    optimizedPrompt: optimizePrompt(p6b, "summarization"),
    category: "summarization",
    complexity: c6b,
    groqClient: groq6b.client,
    tier2Client: tier2_6b.client,
  });
  assert(
    c6b.level === "medium" && res6b.tier === 1,
    `6b. Medium summarization uses Tier 1 (level=${c6b.level}, tier=${res6b.tier})`
  );

  // 7 & 8. Tier 0 cache & arithmetic unchanged
  const mathOpt = optimizePrompt("What is 847 * 23 + 1500?", "math");
  const resMath = await runCascade({
    optimizedPrompt: mathOpt,
    category: "math",
    complexity: estimateComplexity("What is 847 * 23 + 1500?", { intent: "math" }),
    groqClient: groq1.client,
  });
  assert(resMath.tier === 0 && resMath.tier0Source === "arithmetic", "7. Tier 0 arithmetic unchanged");

  const resCache = await runCascade({
    optimizedPrompt: optimizePrompt(p6b, "summarization"),
    category: "summarization",
    complexity: c6b,
    groqClient: groq6b.client,
  });
  assert(resCache.tier === 0 && resCache.tier0Source === "cache", "8. Tier 0 exact cache unchanged");

  // 9. Tier 1 confidence escalation still works
  clearCache();
  const lowConfGroq = makeStubClient("I cannot provide that information as an AI without access to live data."); // triggers REFUSAL_PHRASES (< 0.65)
  const tier2_9 = makeStubClient(GOOD_TEXT);
  const p9 = "Explain the role of insulin and glucagon in blood glucose.";
  const res9 = await runCascade({
    optimizedPrompt: optimizePrompt(p9, "factual"),
    category: "factual",
    complexity: { level: "low", score: 0.1, signals: [] },
    groqClient: lowConfGroq.client,
    tier2Client: tier2_9.client,
  });
  assert(
    res9.tier === 2 && lowConfGroq.calls() === 1 && tier2_9.calls() === 1,
    `9. Low-confidence Tier 1 answer escalates to Tier 2 (reason=${res9.routingReason})`
  );

  // 10. BYOK key and custom BaseURL accepted (connection refused to local closed port -> falls back to T3)
  clearCache();
  const groq10 = makeStubClient(GOOD_CODE);
  const res10 = await runCascade({
    optimizedPrompt: optimizePrompt(p3, "code"),
    category: "code",
    complexity: c3,
    byok: { apiKey: "sk-test-byok", baseUrl: "http://127.0.0.1:1/v1" },
    groqClient: groq10.client,
  });
  assert(
    res10.tier === 3 && res10.routingReason?.includes("Tier 2 failed"),
    `10. BYOK custom BaseURL attempted Tier 2 and fell back to Tier 3 on failure (${res10.routingReason})`
  );

  // 11. Degraded response accounting preserved
  clearCache();
  const failRes = await runCascade({
    optimizedPrompt: optimizePrompt(p1, "code"),
    category: "code",
    complexity: c1,
    groqClient: makeFailingClient(),
  });
  const degSavings = computeCompareSavings({
    naive: { answer: "Valid", tokensIn: 50, tokensOut: 50, costUsd: 0.001 },
    optimized: { tokensIn: failRes.tokensIn, tokensOut: failRes.tokensOut, costUsd: 0, degraded: failRes.degraded },
  });
  assert(
    failRes.degraded && !degSavings.savingsValid && degSavings.tokenSavingsPct === null,
    "11. Degraded response accounting still invalidates savings"
  );

  // 12. Identical intent ("code") with different complexity takes different routes
  assert(
    res1.tier === 1 && res3.tier === 2,
    `12. Same intent ("code"): low -> Tier ${res1.tier}, high -> Tier ${res3.tier}`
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
