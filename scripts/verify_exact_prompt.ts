/**
 * Verify the exact failing prompt now works after the max_tokens fix.
 * Usage: npx tsx scripts/verify_exact_prompt.ts
 */
import * as fs from "fs";
import * as path from "path";

const envPath = path.join(process.cwd(), ".env.local");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf-8").split("\n")) {
    const t = line.trim();
    if (t && !t.startsWith("#")) {
      const [k, ...v] = t.split("=");
      if (k && v.length) process.env[k.trim()] = v.join("=").trim().replace(/^["']|["']$/g, "");
    }
  }
}

import { runOptimizedPipeline, runNaivePipeline } from "../lib/engine/pipeline";
import { computeQualityPreservation } from "../lib/engine/scorer";

const PROMPT = `A global shipping company is building an automated drone delivery network. The network consists of N distribution centers (nodes) connected by M one-way flight paths (directed edges). Each flight path has a specific travel time in minutes. To ensure the network is robust, the company wants to identify "Critical Transfer Hubs." A distribution center X is considered a Critical Transfer Hub if it meets both of the following conditions: Reachability: A drone can start at X and successfully reach every other distribution center in the network through a sequence of flight paths. Bottleneck Efficiency: If distribution center X is completely shut down for maintenance (removing it and all its incoming/outgoing flight paths), the shortest travel time between at least one pair of other centers increases, or they become completely disconnected. Your task is to write a function that finds all Critical Transfer Hubs in the network.`;

async function main() {
  console.log("═".repeat(60));
  console.log("  Verification: Exact Failing Prompt");
  console.log("═".repeat(60));
  console.log("\nPrompt length:", PROMPT.length, "chars\n");

  console.log("Running naive pipeline...");
  const naive = await runNaivePipeline(PROMPT);
  console.log("NAIVE:");
  console.log("  answer length:", naive.answer.length);
  console.log("  tokensIn:", naive.tokensIn, "| tokensOut:", naive.tokensOut);
  console.log("  costUsd:", naive.costUsd.toFixed(6));
  console.log("  answer empty:", !naive.answer.trim());
  console.log("  answer preview:", JSON.stringify(naive.answer.slice(0, 120)));

  console.log("\nWaiting 3s before optimized call...");
  await new Promise(r => setTimeout(r, 3000));

  console.log("\nRunning optimized pipeline...");
  const opt = await runOptimizedPipeline(PROMPT);
  console.log("\nOPTIMIZED:");
  console.log("  intentCategory:", opt.intentCategory);
  console.log("  tierUsed:", opt.tierUsed);
  console.log("  degraded:", opt.degraded);
  console.log("  routingConfidence:", opt.routingConfidence.toFixed(2));
  console.log("  answer length:", opt.answer.length);
  console.log("  totalTokensIn:", opt.totalTokensIn, "| totalTokensOut:", opt.totalTokensOut);
  console.log("  answer empty:", !opt.answer.trim());
  console.log("  answer preview:", JSON.stringify(opt.answer.slice(0, 150)));

  if (!naive.answer.trim() || !opt.answer.trim()) {
    console.log("\n❌ One or both answers are still empty");
    process.exit(1);
  }

  console.log("\nComputing quality...");
  const quality = await computeQualityPreservation(opt.answer, naive.answer);
  console.log("  qualityPreservation:", (quality * 100).toFixed(1) + "%");

  const naiveTotal = naive.tokensIn + naive.tokensOut;
  const optTotal = opt.totalTokensIn + opt.totalTokensOut;
  const tokenSavings = ((naiveTotal - optTotal) / naiveTotal * 100);
  console.log("  tokenSavingsPct:", tokenSavings.toFixed(1) + "%");

  console.log("\n" + "═".repeat(60));
  if (!opt.degraded && opt.answer.trim().length > 0 && quality > 0) {
    console.log("  ✅ PASS: Exact prompt produces valid optimized result");
  } else {
    console.log("  ❌ FAIL: Still degraded or empty");
    process.exit(1);
  }
  console.log("═".repeat(60));
}

main().catch(err => { console.error("Fatal:", err); process.exit(1); });
