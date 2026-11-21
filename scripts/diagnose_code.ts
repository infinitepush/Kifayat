/**
 * Kifayat — Code Intent Diagnostic Script
 *
 * Sends a detailed coding prompt through the optimized pipeline,
 * logging every intermediate value to trace where the 2-token output comes from.
 *
 * Usage: npx tsx scripts/diagnose_code.ts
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

import OpenAI from "openai";
import { optimizePrompt, postProcessAnswer, estimateTokens, INTENT_MAX_TOKENS } from "../lib/engine/optimizer";
import { scoreRoutingConfidence } from "../lib/engine/confidence";
import { classifyIntent } from "../lib/engine/classifier";

const TIER1_MODEL = "openai/gpt-oss-20b";
const TIER3_MODEL = "openai/gpt-oss-20b";

const DETAILED_CODE_PROMPT = `Write a function in Python that implements binary search on a sorted list.
The function should:
- Accept a sorted list and a target value as parameters
- Return the index of the target if found, or -1 if not found
- Use an iterative approach
- Include proper docstring documentation
- Include a few example test cases
- Handle edge cases like empty list and single element list`;

async function diagnose() {
  console.log("═══════════════════════════════════════════════════");
  console.log("  Kifayat Code Intent Diagnostic");
  console.log("═══════════════════════════════════════════════════\n");

  if (!process.env.GROQ_API_KEY) {
    console.error("ERROR: GROQ_API_KEY not set");
    process.exit(1);
  }

  const groqClient = new OpenAI({
    apiKey: process.env.GROQ_API_KEY,
    baseURL: "https://api.groq.com/openai/v1",
  });

  // ── Step 1: Classification ──────────────────────────────────────────────
  console.log("STEP 1: Classification");
  console.log("─────────────────────");
  const classification = await classifyIntent(DETAILED_CODE_PROMPT, groqClient);
  console.log("  category     :", classification.category);
  console.log("  confidence   :", classification.confidence);
  console.log("  modelFallback:", classification.usedModelFallback);
  console.log();

  // ── Step 2: Optimizer output ───────────────────────────────────────────
  console.log("STEP 2: Optimizer");
  console.log("─────────────────");
  const optimized = optimizePrompt(DETAILED_CODE_PROMPT, "code");
  console.log("  userPrompt (first 100 chars):", JSON.stringify(optimized.userPrompt.slice(0, 100)));
  console.log("  systemPrompt (first 80 chars):", JSON.stringify(optimized.systemPrompt.slice(0, 80)));
  console.log("  maxTokens   :", optimized.maxTokens);
  console.log("  inputTokensSaved:", optimized.inputTokensSaved);
  console.log("  INTENT_MAX_TOKENS[code] =", INTENT_MAX_TOKENS["code"]);
  console.log();

  // ── Step 3: Raw Tier 3 API call ────────────────────────────────────────
  console.log("STEP 3: Raw Tier 3 API Call (openai/gpt-oss-20b via Groq)");
  console.log("──────────────────────────────────────────────────────────");
  const tier3MaxTokens = Math.min(optimized.maxTokens * 2, 1024);
  console.log("  max_tokens sent to Tier 3:", tier3MaxTokens);
  console.log("  (formula: Math.min(maxTokens * 2, 1024) = Math.min(" + optimized.maxTokens * 2 + ", 1024))");
  console.log();

  try {
    const start = Date.now();
    const response = await groqClient.chat.completions.create({
      model: TIER3_MODEL,
      messages: [
        { role: "system", content: optimized.systemPrompt },
        { role: "user", content: optimized.userPrompt },
      ],
      max_tokens: tier3MaxTokens,
      temperature: 0.1,
    });
    const latencyMs = Date.now() - start;

    console.log("  HTTP status   : 200 OK (no exception thrown)");
    console.log("  latencyMs     :", latencyMs);
    console.log("  finish_reason :", response.choices[0]?.finish_reason);
    console.log("  model         :", response.model);
    console.log();

    // Raw content
    const rawContent = response.choices[0]?.message?.content ?? "";
    console.log("  RAW content length:", rawContent.length, "chars");
    console.log("  RAW content (first 300 chars):");
    console.log("  " + JSON.stringify(rawContent.slice(0, 300)));
    console.log();

    // Usage
    console.log("  usage.prompt_tokens    :", response.usage?.prompt_tokens);
    console.log("  usage.completion_tokens:", response.usage?.completion_tokens);
    console.log("  usage.total_tokens     :", response.usage?.total_tokens);
    const reasoningTokens = (response.usage as any)?.completion_tokens_details?.reasoning_tokens ?? 0;
    console.log("  reasoning_tokens       :", reasoningTokens);
    console.log();

    // Post-processing
    const processed = postProcessAnswer(rawContent, "code");
    console.log("STEP 4: Post-Processing");
    console.log("───────────────────────");
    console.log("  PROCESSED content length:", processed.length, "chars");
    console.log("  PROCESSED content (first 300 chars):");
    console.log("  " + JSON.stringify(processed.slice(0, 300)));
    console.log();

    // Token accounting
    const rawTokensOut = response.usage?.completion_tokens ?? estimateTokens(processed);
    const effectiveTokensOut = Math.max(estimateTokens(processed), rawTokensOut - reasoningTokens);
    console.log("STEP 5: Token Accounting");
    console.log("────────────────────────");
    console.log("  estimateTokens(processed)    :", estimateTokens(processed));
    console.log("  rawTokensOut                 :", rawTokensOut);
    console.log("  rawTokensOut - reasoningToks :", rawTokensOut - reasoningTokens);
    console.log("  effectiveTokensOut (stored)  :", effectiveTokensOut);
    console.log();

    // Routing confidence
    const confidence = scoreRoutingConfidence(processed, "code");
    console.log("STEP 6: Routing Confidence");
    console.log("──────────────────────────");
    console.log("  routingConfidence:", confidence);
    console.log();

    // Summary
    console.log("STEP 7: Diagnosis");
    console.log("─────────────────");
    if (processed.trim().length === 0) {
      console.log("  🔴 BUG CONFIRMED: postProcessAnswer() produced an EMPTY string.");
      console.log("  Raw was:", JSON.stringify(rawContent.slice(0, 200)));
    } else if (processed.trim().length < 30) {
      console.log("  🟡 WARNING: postProcessAnswer() produced a very short response:");
      console.log("     ", JSON.stringify(processed));
    } else {
      console.log("  🟢 Response looks valid (" + processed.length + " chars)");
    }

    if (response.choices[0]?.finish_reason === "length") {
      console.log("  🔴 BUG: finish_reason = 'length' — model was TRUNCATED by max_tokens cap!");
      console.log("     max_tokens sent:", tier3MaxTokens);
      console.log("     This means the model had more to say but was cut off.");
    } else if (response.choices[0]?.finish_reason === "stop") {
      console.log("  ✓ finish_reason = 'stop' — model completed normally");
    } else {
      console.log("  ⚠ finish_reason = '" + response.choices[0]?.finish_reason + "'");
    }

    if (effectiveTokensOut <= 5) {
      console.log("  🔴 CRITICAL: effectiveTokensOut =", effectiveTokensOut, "— almost certainly wrong.");
      console.log("     If rawContent is long but processed is short, postProcessAnswer is the culprit.");
      console.log("     If rawContent is short too, the model returned nothing.");
    }

  } catch (err: any) {
    console.log("  🔴 API CALL FAILED:", err?.message ?? String(err));
    console.log("  status:", err?.status);
    console.log("  This means Tier 3 is being caught by the try/catch in callModel()");
    console.log("  and returning degraded=true with answer='I was unable to process...'");
  }

  console.log();
  console.log("═══════════════════════════════════════════════════");
  console.log("  Also testing: Simple code prompt (should be smaller output)");
  console.log("═══════════════════════════════════════════════════\n");

  const SIMPLE_CODE_PROMPT = "Write a Python function to check if a number is even.";
  const simpleOptimized = optimizePrompt(SIMPLE_CODE_PROMPT, "code");
  const simpleTier3MaxTokens = Math.min(simpleOptimized.maxTokens * 2, 1024);

  try {
    const response2 = await groqClient.chat.completions.create({
      model: TIER3_MODEL,
      messages: [
        { role: "system", content: simpleOptimized.systemPrompt },
        { role: "user", content: simpleOptimized.userPrompt },
      ],
      max_tokens: simpleTier3MaxTokens,
      temperature: 0.1,
    });

    const rawContent2 = response2.choices[0]?.message?.content ?? "";
    const processed2 = postProcessAnswer(rawContent2, "code");
    console.log("SIMPLE PROMPT RESULT:");
    console.log("  finish_reason:", response2.choices[0]?.finish_reason);
    console.log("  raw length   :", rawContent2.length);
    console.log("  processed len:", processed2.length);
    console.log("  completion_tokens:", response2.usage?.completion_tokens);
    console.log("  preview:", JSON.stringify(processed2.slice(0, 150)));
  } catch (err: any) {
    console.log("  Simple prompt also failed:", err?.message);
  }
}

diagnose().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
