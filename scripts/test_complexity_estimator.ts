/**
 * Kifayat — Complexity Estimator Unit Tests (Task 13)
 *
 * Tests all 12 required scenarios for Candidate D in lib/engine/complexity.ts.
 * Usage: npx tsx scripts/test_complexity_estimator.ts
 */

import { estimateComplexity } from "../lib/engine/complexity";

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

function runTests() {
  console.log("══════════════════════════════════════════════════");
  console.log("  Kifayat — Complexity Estimator Tests");
  console.log("══════════════════════════════════════════════════\n");

  // 1. Simple code prompt -> low
  const r1 = estimateComplexity("Write a Java function to reverse a string.", { intent: "code" });
  assert(r1.level === "low", `1. Simple code -> low (got ${r1.level}, score=${r1.score.toFixed(2)})`);

  // 2. Complex architecture prompt -> high
  const r2 = estimateComplexity(
    "Design a distributed rate limiter across multiple API gateway nodes with Redis Lua scripts, clock-skew tolerance, and graceful degradation.",
    { intent: "code" }
  );
  assert(r2.level === "high", `2. Complex architecture -> high (got ${r2.level}, score=${r2.score.toFixed(2)})`);

  // 3. Simple arithmetic prompt -> low
  const r3 = estimateComplexity("What is 15% of 240?", { intent: "math" });
  assert(r3.level === "low", `3. Simple arithmetic -> low (got ${r3.level}, score=${r3.score.toFixed(2)})`);

  // 4. Multi-step mathematical proof -> high
  const r4 = estimateComplexity(
    "Prove by mathematical induction that 2^n > n^2 for all integers n >= 5, and verify all base cases.",
    { intent: "math" }
  );
  assert(r4.level === "high", `4. Mathematical proof -> high (got ${r4.level}, score=${r4.score.toFixed(2)})`);

  // 5. Short but difficult prompt -> high
  const r5 = estimateComplexity("Design a Raft consensus state machine with log compaction.", { intent: "code" });
  assert(r5.level === "high", `5. Short-but-difficult -> high (got ${r5.level}, score=${r5.score.toFixed(2)})`);

  // 6. Long but easy prompt -> low
  const r6 = estimateComplexity(
    "Give a 2-sentence summary of this announcement: The city library will close early at 5 PM on Thursday for annual carpet cleaning and electrical inspection. All book drops remain open 24 hours, digital lending is unaffected, and normal hours resume Friday at 9 AM.",
    { intent: "summarization" }
  );
  assert(r6.level === "low", `6. Long-but-easy -> low (got ${r6.level}, score=${r6.score.toFixed(2)})`);

  // 7. Multiple independent simple subtasks -> low
  const r7 = estimateComplexity("1. What is 5 + 7? 2. What is 9 * 3?", { intent: "math", subtaskCount: 2 });
  assert(r7.level === "low", `7. Multi simple subtasks -> low (got ${r7.level}, score=${r7.score.toFixed(2)})`);

  // 8. Dependency-heavy prompt -> high
  const r8 = estimateComplexity(
    "Synthesize three decades of distributed systems papers (Lamport clocks, Dynamo, Spanner) and reconcile conflicting consistency models under partitions.",
    { intent: "summarization" }
  );
  assert(r8.level === "high", `8. Dependency-heavy -> high (got ${r8.level}, score=${r8.score.toFixed(2)})`);

  // 9. Technical keywords in simple explanatory context -> low or medium (never high)
  const r9 = estimateComplexity("What does the keyword async mean in JavaScript in two sentences?", { intent: "code" });
  assert(r9.level === "low", `9. Technical keyword simple explanation -> low (got ${r9.level}, score=${r9.score.toFixed(2)})`);

  // 10. Missing / empty / unreliable signals -> safe low fallback
  const r10 = estimateComplexity("   ");
  assert(r10.level === "low" && r10.score === 0, `10. Empty/missing input -> low/0 (got ${r10.level}, ${r10.score})`);

  // 11. Deterministic repeated output
  const pDet = "Compare the trade-offs between optimistic locking and pessimistic locking.";
  const a1 = estimateComplexity(pDet, { intent: "reasoning" });
  const a2 = estimateComplexity(pDet, { intent: "reasoning" });
  assert(
    a1.level === a2.level && a1.score === a2.score && a1.signals.join(",") === a2.signals.join(","),
    "11. Deterministic repeated execution"
  );

  // 12. No raw prompt text in signals
  const secretPrompt = "SECRET_TOKEN_XYZ_999 Design a distributed consensus engine with fault tolerance";
  const r12 = estimateComplexity(secretPrompt, { intent: "code" });
  assert(
    !JSON.stringify(r12).includes("SECRET_TOKEN_XYZ_999"),
    "12. No raw prompt text exposed in ComplexityResult signals"
  );

  console.log("\n══════════════════════════════════════════════════");
  console.log(`  Results: ${passed} passed, ${failed} failed`);
  console.log("══════════════════════════════════════════════════\n");

  if (failed > 0) process.exit(1);
}

runTests();
