/**
 * Kifayat — Surgical Diagnostic: Exact Failing Prompt
 *
 * Captures EVERY stage of the pipeline for the exact coding prompt
 * that is currently failing in production.
 *
 * Logs are sanitized — no API keys appear in output.
 *
 * Usage: npx tsx scripts/diagnose_exact.ts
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

import OpenAI from "openai";
import { classifyIntent } from "../lib/engine/classifier";
import { optimizePrompt, postProcessAnswer, INTENT_MAX_TOKENS } from "../lib/engine/optimizer";

// ── The exact failing prompt ──────────────────────────────────────────────────
const PROMPT = `A global shipping company is building an automated drone delivery network. The network consists of N distribution centers (nodes) connected by M one-way flight paths (directed edges). Each flight path has a specific travel time in minutes. To ensure the network is robust, the company wants to identify "Critical Transfer Hubs." A distribution center X is considered a Critical Transfer Hub if it meets both of the following conditions: Reachability: A drone can start at X and successfully reach every other distribution center in the network through a sequence of flight paths. Bottleneck Efficiency: If distribution center X is completely shut down for maintenance (removing it and all its incoming/outgoing flight paths), the shortest travel time between at least one pair of other centers increases, or they become completely disconnected. Your task is to write a function that finds all Critical Transfer Hubs in the network.`;

const GROQ_BASE = "https://api.groq.com/openai/v1";
const TIER3_MODEL = "openai/gpt-oss-20b";
const NAIVE_MODEL = "openai/gpt-oss-120b";

function sep(label: string) {
  console.log(`\n${"═".repeat(60)}`);
  console.log(`  ${label}`);
  console.log("═".repeat(60));
}

function redactKey(s: string): string {
  return s?.replace(/[a-zA-Z0-9_-]{20,}/g, (m) => m.slice(0, 6) + "..." + m.slice(-4));
}

async function main() {
  if (!process.env.GROQ_API_KEY) { console.error("GROQ_API_KEY not set"); process.exit(1); }

  const groq = new OpenAI({ apiKey: process.env.GROQ_API_KEY, baseURL: GROQ_BASE });

  // ──────────────────────────────────────────────────────────────────────────
  // STAGE 1: Classification
  // ──────────────────────────────────────────────────────────────────────────
  sep("STAGE 1: Classification");
  const classification = await classifyIntent(PROMPT, groq);
  console.log("category:", classification.category);
  console.log("confidence:", classification.confidence);
  console.log("method:", classification.method);

  // ──────────────────────────────────────────────────────────────────────────
  // STAGE 2: Optimizer output
  // ──────────────────────────────────────────────────────────────────────────
  sep("STAGE 2: Optimizer output");
  const category = classification.category;
  const opt = optimizePrompt(PROMPT, category);
  console.log("category used:", category);
  console.log("inputTokensSaved:", opt.inputTokensSaved);
  console.log("maxTokens:", opt.maxTokens);
  console.log("\n--- systemPrompt ---");
  console.log(opt.systemPrompt);
  console.log("\n--- userPrompt (first 200 chars) ---");
  console.log(opt.userPrompt.slice(0, 200));
  console.log("...");
  console.log("userPrompt length:", opt.userPrompt.length, "chars");

  // ──────────────────────────────────────────────────────────────────────────
  // STAGE 3: Naive Groq call (raw, no system prompt)
  // ──────────────────────────────────────────────────────────────────────────
  sep("STAGE 3: Naive Groq call — openai/gpt-oss-120b (no system prompt)");
  console.log("model:", NAIVE_MODEL);
  console.log("max_tokens: 2048");
  console.log("messages: [{ role: user, content: <prompt> }]");
  console.log("Making request...");

  try {
    const naiveResp = await groq.chat.completions.create({
      model: NAIVE_MODEL,
      messages: [{ role: "user", content: PROMPT }],
      max_tokens: 2048,
    });
    const naiveRaw = naiveResp.choices[0]?.message?.content ?? "";
    console.log("\nHTTP status: 200 (success)");
    console.log("finish_reason:", naiveResp.choices[0]?.finish_reason);
    console.log("completion_tokens:", naiveResp.usage?.completion_tokens);
    console.log("prompt_tokens:", naiveResp.usage?.prompt_tokens);
    console.log("raw content length:", naiveRaw.length);
    console.log("raw content (first 300 chars):");
    console.log(JSON.stringify(naiveRaw.slice(0, 300)));
    console.log("contains <thought>:", naiveRaw.includes("<thought>"));
    console.log("contains ```:", naiveRaw.includes("```"));
  } catch (err: any) {
    console.error("NAIVE CALL FAILED:", err?.status, err?.message);
  }

  await new Promise(r => setTimeout(r, 3000));

  // ──────────────────────────────────────────────────────────────────────────
  // STAGE 4: Optimized Tier 3 Groq call (with system prompt, max_tokens=1024)
  // ──────────────────────────────────────────────────────────────────────────
  sep("STAGE 4: Optimized Tier 3 — openai/gpt-oss-20b (with system prompt)");
  const tier3MaxTokens = Math.min(opt.maxTokens * 2, 1024);
  console.log("model:", TIER3_MODEL);
  console.log("max_tokens:", tier3MaxTokens);
  console.log("temperature:", category === "code" ? 0.1 : 0.3);
  console.log("messages:");
  console.log("  [0] role: system, content:", JSON.stringify(opt.systemPrompt.slice(0, 80) + "..."));
  console.log("  [1] role: user, content (first 100 chars):", JSON.stringify(opt.userPrompt.slice(0, 100)));
  console.log("\nMaking request...");

  try {
    const optResp = await groq.chat.completions.create({
      model: TIER3_MODEL,
      messages: [
        { role: "system", content: opt.systemPrompt },
        { role: "user", content: opt.userPrompt },
      ],
      max_tokens: tier3MaxTokens,
      temperature: 0.1,
    });

    const rawContent = optResp.choices[0]?.message?.content ?? "";
    const finishReason = optResp.choices[0]?.finish_reason ?? "unknown";
    const completionTokens = optResp.usage?.completion_tokens ?? 0;
    const promptTokens = optResp.usage?.prompt_tokens ?? 0;

    console.log("\nHTTP status: 200 (success)");
    console.log("finish_reason:", finishReason);
    console.log("completion_tokens:", completionTokens);
    console.log("prompt_tokens:", promptTokens);
    console.log("raw content length:", rawContent.length);
    console.log("raw content is null/undefined:", optResp.choices[0]?.message?.content === null || optResp.choices[0]?.message?.content === undefined);

    // Check for special structures
    console.log("\n--- Content analysis ---");
    console.log("starts with <thought>:", rawContent.trimStart().startsWith("<thought>"));
    console.log("contains <thought>:", rawContent.includes("<thought>"));
    console.log("contains ```:", rawContent.includes("```"));
    console.log("contains 'def ':", rawContent.includes("def "));
    console.log("contains 'function':", rawContent.includes("function"));
    console.log("contains 'class ':", rawContent.includes("class "));

    // Show full raw content (up to 600 chars)
    console.log("\n--- Raw content (first 600 chars) ---");
    console.log(JSON.stringify(rawContent.slice(0, 600)));

    if (rawContent.length > 600) {
      console.log("... (total length:", rawContent.length, ")");
      console.log("\n--- Raw content (last 200 chars) ---");
      console.log(JSON.stringify(rawContent.slice(-200)));
    }

    // ──────────────────────────────────────────────────────────────────────
    // STAGE 5: Apply PREAMBLE_PATTERNS step by step
    // ──────────────────────────────────────────────────────────────────────
    sep("STAGE 5: postProcessAnswer() — step-by-step");

    const PREAMBLE_PATTERNS = [
      { name: "<thought> strip", pat: /<thought>[\s\S]*?<\/thought>/gi },
      { name: "certainly/of course/sure", pat: /^(certainly|of course|sure)[!,.]?\s*/i },
      { name: "great/good/excellent question", pat: /^(great question|good question|excellent question)[!,.]?\s*/i },
      { name: "I'd be happy to help", pat: /^I('d| would) (be happy to|love to) help[^.]*\.\s*/i },
      { name: "as an AI", pat: /^(as an AI|as a language model)[^.]*\.\s*/i },
      { name: "here is/here's [answer|code|...]", pat: /^(here is|here's) (the |a |your )(answer|response|solution|code|translation|summary)[^:]*:\s*/i },
      { name: "let me/I'll/I will [help|solve]", pat: /^(let me|I'll|I will) (help|answer|explain|solve)[^.]*\.\s*/i },
    ];

    let text = rawContent.trim();
    console.log("Input length:", text.length);

    for (const { name, pat } of PREAMBLE_PATTERNS) {
      const before = text.length;
      text = text.replace(pat, "");
      const after = text.length;
      if (before !== after) {
        console.log(`✂ Pattern [${name}]: removed ${before - after} chars`);
        console.log("  remaining (first 100 chars):", JSON.stringify(text.slice(0, 100)));
      }
    }

    console.log("\npostProcessAnswer() final output length:", text.trim().length);
    console.log("postProcessAnswer() final output (first 200 chars):");
    console.log(JSON.stringify(text.trim().slice(0, 200)));
    console.log("\nIS EMPTY:", !text.trim());

  } catch (err: any) {
    console.error("\nOPTIMIZED CALL FAILED:");
    console.error("status:", err?.status);
    console.error("error type:", err?.error?.type);
    console.error("error message:", err?.message);
    console.error("error code:", err?.error?.code);
  }

  await new Promise(r => setTimeout(r, 3000));

  // ──────────────────────────────────────────────────────────────────────────
  // STAGE 6: Try with higher max_tokens to see if that changes behavior
  // ──────────────────────────────────────────────────────────────────────────
  sep("STAGE 6: Optimized call with max_tokens=2048 (diagnostic only)");
  console.log("Purpose: determine if 1024 cap is causing truncation-before-code");
  console.log("model:", TIER3_MODEL, "| max_tokens: 2048");

  try {
    const diagResp = await groq.chat.completions.create({
      model: TIER3_MODEL,
      messages: [
        { role: "system", content: opt.systemPrompt },
        { role: "user", content: opt.userPrompt },
      ],
      max_tokens: 2048,
      temperature: 0.1,
    });

    const diagRaw = diagResp.choices[0]?.message?.content ?? "";
    const diagFinish = diagResp.choices[0]?.finish_reason ?? "unknown";

    console.log("\nfinish_reason:", diagFinish);
    console.log("completion_tokens:", diagResp.usage?.completion_tokens);
    console.log("raw length:", diagRaw.length);
    console.log("contains <thought>:", diagRaw.includes("<thought>"));
    console.log("contains ```:", diagRaw.includes("```"));
    console.log("raw (first 400 chars):", JSON.stringify(diagRaw.slice(0, 400)));

    // Apply postProcessAnswer
    let diagText = diagRaw.trim();
    for (const pat of [
      /<thought>[\s\S]*?<\/thought>/gi,
      /^(certainly|of course|sure)[!,.]?\s*/i,
      /^(great question|good question|excellent question)[!,.]?\s*/i,
      /^I('d| would) (be happy to|love to) help[^.]*\.\s*/i,
      /^(as an AI|as a language model)[^.]*\.\s*/i,
      /^(here is|here's) (the |a |your )(answer|response|solution|code|translation|summary)[^:]*:\s*/i,
      /^(let me|I'll|I will) (help|answer|explain|solve)[^.]*\.\s*/i,
    ]) {
      diagText = diagText.replace(pat, "");
    }
    console.log("\nAfter postProcessAnswer(), length:", diagText.trim().length);
    console.log("IS EMPTY:", !diagText.trim());

  } catch (err: any) {
    console.error("DIAG CALL FAILED:", err?.status, err?.message);
  }

  // ──────────────────────────────────────────────────────────────────────────
  // STAGE 7: Test postProcessAnswer with a known-good code answer
  // ──────────────────────────────────────────────────────────────────────────
  sep("STAGE 7: postProcessAnswer — known-good inputs");

  const testCases = [
    {
      label: "valid code fence (no preamble)",
      raw: "```python\ndef find_critical_hubs(n, edges):\n    pass\n```",
    },
    {
      label: "thought-tag wrapping entire response",
      raw: "<thought>Let me think about this problem carefully. The algorithm needs to check for strong connectivity...</thought>",
    },
    {
      label: "thought-tag then code",
      raw: "<thought>I need to implement this carefully.</thought>\n\n```python\ndef find_critical_hubs(n, edges):\n    pass\n```",
    },
    {
      label: "here is the code preamble only",
      raw: "Here is the code:",
    },
    {
      label: "here is the solution then code",
      raw: "Here is the solution:\n\n```python\ndef find_critical_hubs(n, edges):\n    pass\n```",
    },
  ];

  for (const { label, raw } of testCases) {
    let text = raw.trim();
    for (const pat of [
      /<thought>[\s\S]*?<\/thought>/gi,
      /^(certainly|of course|sure)[!,.]?\s*/i,
      /^(great question|good question|excellent question)[!,.]?\s*/i,
      /^I('d| would) (be happy to|love to) help[^.]*\.\s*/i,
      /^(as an AI|as a language model)[^.]*\.\s*/i,
      /^(here is|here's) (the |a |your )(answer|response|solution|code|translation|summary)[^:]*:\s*/i,
      /^(let me|I'll|I will) (help|answer|explain|solve)[^.]*\.\s*/i,
    ]) { text = text.replace(pat, ""); }
    console.log(`\n[${label}]`);
    console.log("  input length:", raw.length);
    console.log("  output length:", text.trim().length);
    console.log("  empty:", !text.trim());
    if (text.trim().length > 0) console.log("  output (first 80):", JSON.stringify(text.trim().slice(0, 80)));
  }

  sep("DIAGNOSTIC COMPLETE");
  console.log("Check the output above to identify FIRST FAILURE POINT.");
}

main().catch(err => { console.error("Fatal:", err); process.exit(1); });
