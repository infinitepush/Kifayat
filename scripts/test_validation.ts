/**
 * Kifayat — Validation & Regression Test Suite
 *
 * Usage: npx tsx scripts/test_validation.ts
 */

import * as fs from "fs";
import * as path from "path";

// Load .env.local
const envPath = path.join(process.cwd(), ".env.local");
if (fs.existsSync(envPath)) {
  const envContent = fs.readFileSync(envPath, "utf-8");
  for (const line of envContent.split("\n")) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith("#")) {
      const [key, ...rest] = trimmed.split("=");
      if (key && rest.length > 0) {
        process.env[key.trim()] = rest.join("=").trim().replace(/^["']|["']$/g, "");
      }
    }
  }
}

import { estimateCostUsd, runOptimizedPipeline } from "../lib/engine/pipeline";
import { computeQualityPreservation } from "../lib/engine/scorer";

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ FAIL: ${message}`);
    process.exit(1);
  } else {
    console.log(`✓ PASS: ${message}`);
  }
}

async function runTests() {
  console.log("==========================================");
  console.log("  Kifayat Engine Validation Tests        ");
  console.log("==========================================\n");

  // Test 1: Model pricing key validity for all Tiers
  console.log("Test 1: Model Pricing Key Validity");
  const modelKeys = ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "gpt-4o-mini", "gpt-4o"];
  for (const m of modelKeys) {
    const cost = estimateCostUsd(m, 1000, 1000);
    assert(cost > 0, `estimateCostUsd for ${m} returns non-zero cost: ${cost}`);
  }

  // Test 2: Tier 0 natural language arithmetic parsing
  console.log("\nTest 2: Tier 0 Natural Language Arithmetic Parsing");
  const mathPrompt = "Calculate the square root of 2025.";
  const optResult = await runOptimizedPipeline(mathPrompt);
  assert(optResult.tierUsed === 0, `Math prompt '${mathPrompt}' routes to Tier 0`);
  assert(optResult.answer === "45", `Tier 0 calculates answer 45`);
  assert(optResult.totalTokensIn === 0 && optResult.totalTokensOut === 0, "Tier 0 consumes 0 tokens");

  // Test 3: Quality Scorer containment shortcut
  console.log("\nTest 3: Quality Scorer Containment Shortcut");
  const score1 = await computeQualityPreservation("Negative", "The sentiment of this review is Negative.");
  assert(score1 === 1.0, `Exact single-word answer inside long response scores 1.0 quality (got ${score1})`);

  // Test 4: Quality Scorer exact match shortcut
  const score2 = await computeQualityPreservation("45", "45");
  assert(score2 === 1.0, `Exact match scores 1.0 quality (got ${score2})`);

  console.log("\n==========================================");
  console.log("  ALL 4 VALIDATION TESTS PASSED CLEANLY!  ");
  console.log("==========================================\n");
}

runTests().catch((err) => {
  console.error("Fatal test error:", err);
  process.exit(1);
});
