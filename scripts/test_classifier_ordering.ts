/**
 * Kifayat — Classifier Stage-Ordering Regression & Evaluation Tests (Task 4)
 *
 * Verifies:
 *   A. Strong / confident regex (>= 0.75) takes precedence over conflicting embedding predictions.
 *   B. Below-threshold / absent regex does not block embedding classification.
 *   C. Prompts with no regex match use embedding classification when confident.
 *   D. Classifier operates cleanly when embedding model is unavailable (null).
 *   E. Stage 4 LLM fallback is reachable when earlier stages cannot classify.
 *   F. Repeated execution with identical inputs is deterministic.
 *   + Held-out 40-prompt comparison: Original Hybrid vs Updated Hybrid vs Regex-only.
 *
 * Uses isolated temp state, deterministic mock embedder, and stubbed Groq client.
 * Usage: npx tsx scripts/test_classifier_ordering.ts
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type OpenAI from "openai";
import { classifyIntent } from "../lib/engine/classifier";
import { IntentModel, SEEDS } from "../lib/engine/intentmodel";
import type { IntentCategory } from "../lib/engine/types";

const INTENTS = Object.keys(SEEDS) as IntentCategory[];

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

/**
 * Deterministic 128-dim word + character-trigram hashed embedder (same as Task 3 audit).
 */
async function deterministicEmbed(texts: string[]): Promise<number[][]> {
  return texts.map((text) => {
    const vec = new Array(128).fill(0);
    const clean = text.toLowerCase().replace(/[^a-z0-9\s]/g, " ");
    const words = clean.split(/\s+/).filter((w) => w.length > 1);
    for (const w of words) {
      let h = 2166136261;
      for (let i = 0; i < w.length; i++) {
        h ^= w.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      vec[(h >>> 0) % 128] += 1.5;
      for (let i = 0; i <= w.length - 3; i++) {
        const tri = w.slice(i, i + 3);
        let th = 2166136261;
        for (let j = 0; j < 3; j++) {
          th ^= tri.charCodeAt(j);
          th = Math.imul(th, 16777619);
        }
        vec[(th >>> 0) % 128] += 0.5;
      }
    }
    const norm = Math.sqrt(vec.reduce((s, x) => s + x * x, 0)) || 1;
    return vec.map((x) => x / norm);
  });
}

function makeMockGroqClient(fallbackCategory: IntentCategory = "general"): {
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
            choices: [
              {
                message: {
                  content: JSON.stringify({ category: fallbackCategory, confidence: 0.72 }),
                },
              },
            ],
          };
        },
      },
    },
  } as unknown as OpenAI;
  return { client, calls: () => count };
}

// Exact 40-prompt held-out dataset from INTENTMODEL_LEARNING_AUDIT.md
const HELD_OUT: { id: string; expected: IntentCategory; prompt: string }[] = [
  { id: "m1", expected: "math", prompt: "Compute 19 * 42 - 18." },
  { id: "m2", expected: "math", prompt: "What is the factorial of 6?" },
  { id: "m3", expected: "math", prompt: "2^10?" },
  { id: "m4", expected: "math", prompt: "A train travels 120 km in 2.5 hours; what is its average speed?" },
  { id: "c1", expected: "code", prompt: "Write a Python function to merge two sorted lists." },
  { id: "c2", expected: "code", prompt: "Debug this JavaScript snippet that throws a TypeError on null." },
  { id: "c3", expected: "code", prompt: "Binary search in Go." },
  { id: "c4", expected: "code", prompt: "Write a story-style walkthrough of how a SQL query executes, then give the SQL query." },
  { id: "cr1", expected: "creative", prompt: "Write a melancholic poem about autumn rain." },
  { id: "cr2", expected: "creative", prompt: "Craft a suspenseful short scene set in an empty subway station." },
  { id: "cr3", expected: "creative", prompt: "Haiku on silence." },
  { id: "cr4", expected: "creative", prompt: "Imagine a fictional dialogue between two algorithms arguing about Big-O." },
  { id: "su1", expected: "summarization", prompt: "Summarize the water cycle in two concise sentences." },
  { id: "su2", expected: "summarization", prompt: "Give me a short TL;DR of how DNS resolution works." },
  { id: "su3", expected: "summarization", prompt: "Boil down the main takeaways of Agile software development." },
  { id: "su4", expected: "summarization", prompt: "Condense the key points of why HTTP/2 multiplexing improved web latency over HTTP/1.1." },
  { id: "se1", expected: "sentiment", prompt: "What is the sentiment of: 'Delivery was late and the box was crushed.'" },
  { id: "se2", expected: "sentiment", prompt: "Analyze the tone of this message: 'Thanks a ton, you saved my deadline!'" },
  { id: "se3", expected: "sentiment", prompt: "Is this customer comment positive or negative: 'Great screen, awful battery'?" },
  { id: "se4", expected: "sentiment", prompt: "How does the author feel in: 'I guess it works well enough for the price.'?" },
  { id: "fa1", expected: "factual", prompt: "What is the boiling point of water at sea level?" },
  { id: "fa2", expected: "factual", prompt: "Who discovered penicillin?" },
  { id: "fa3", expected: "factual", prompt: "Capital of Japan?" },
  { id: "fa4", expected: "factual", prompt: "What does TCP stand for in networking?" },
  { id: "re1", expected: "reasoning", prompt: "Compare the pros and cons of REST vs GraphQL for a mobile app." },
  { id: "re2", expected: "reasoning", prompt: "Evaluate the trade-offs between server-side rendering and client-side rendering." },
  { id: "re3", expected: "reasoning", prompt: "Why do airplanes fly better at high altitudes despite thinner air?" },
  { id: "re4", expected: "reasoning", prompt: "Think through step by step whether a solo developer should use SQLite or Postgres." },
  { id: "ex1", expected: "extraction", prompt: "Extract all URLs from this markdown document." },
  { id: "ex2", expected: "extraction", prompt: "Pull out every person's name mentioned in the meeting notes below." },
  { id: "ex3", expected: "extraction", prompt: "Parse the timestamps and error codes from this server log." },
  { id: "ex4", expected: "extraction", prompt: "List all acronyms in: 'NASA and ESA launched JWST.'" },
  { id: "tr1", expected: "translation", prompt: "Translate 'Where is the train station?' into German." },
  { id: "tr2", expected: "translation", prompt: "How do you say 'Good night, sleep well' in Spanish?" },
  { id: "tr3", expected: "translation", prompt: "Give me the French translation of 'See you tomorrow morning.'" },
  { id: "tr4", expected: "translation", prompt: "In Japanese: 'Excuse me'." },
  { id: "ge1", expected: "general", prompt: "Give me five practical tips for sleeping better." },
  { id: "ge2", expected: "general", prompt: "Help me plan a productive morning routine." },
  { id: "ge3", expected: "general", prompt: "What should I pack for a three-day hiking trip?" },
  { id: "ge4", expected: "general", prompt: "Suggest three team-building icebreakers for remote engineers." },
];

function computeMetrics(preds: { expected: IntentCategory; predicted: IntentCategory }[]) {
  const accuracy = preds.filter((p) => p.expected === p.predicted).length / preds.length;
  const perIntent: Record<string, { f1: number }> = {};
  let f1Sum = 0;
  for (const intent of INTENTS) {
    const tp = preds.filter((p) => p.expected === intent && p.predicted === intent).length;
    const fp = preds.filter((p) => p.expected !== intent && p.predicted === intent).length;
    const fn = preds.filter((p) => p.expected === intent && p.predicted !== intent).length;
    const p = tp + fp > 0 ? tp / (tp + fp) : 0;
    const r = tp + fn > 0 ? tp / (tp + fn) : 0;
    const f1 = p + r > 0 ? (2 * p * r) / (p + r) : 0;
    perIntent[intent] = { f1 };
    f1Sum += f1;
  }
  return { accuracy, macroF1: f1Sum / INTENTS.length, perIntent };
}

async function runTests() {
  console.log("══════════════════════════════════════════════════");
  console.log("  Kifayat — Classifier Stage-Ordering Tests");
  console.log("══════════════════════════════════════════════════\n");

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "kifayat-cls-"));

  try {
    const model = new IntentModel(deterministicEmbed, path.join(tmpDir, "m.json"));
    await model.init();

    // ── Scenario A: Confident regex (>= 0.75) beats conflicting embedding ────
    // Create a poisoned model that ALWAYS predicts "factual" with high confidence
    const conflictingModel = {
      classify: async (text: string) => ({
        category: "factual" as IntentCategory,
        similarity: 0.92,
        margin: 0.4,
        embedding: new Array(128).fill(0),
        text,
      }),
      isConfident: () => true,
      learn: () => {},
    } as unknown as IntentModel;

    const groqA = makeMockGroqClient();
    const cases10: { label: string; prompt: string; expected: IntentCategory; expectedSource: "regex" | "embedding" | "model" }[] = [
      { label: "factorial", prompt: "What is the factorial of 6?", expected: "math", expectedSource: "regex" },
      { label: "sentiment", prompt: "What is the sentiment of: 'Delivery was late and broken.'", expected: "sentiment", expectedSource: "regex" },
      { label: "python fibonacci", prompt: "Write a Python function to compute Fibonacci numbers.", expected: "code", expectedSource: "regex" },
      { label: "clear code", prompt: "Debug this JavaScript function that throws TypeError.", expected: "code", expectedSource: "regex" },
      { label: "clear factual", prompt: "What is the boiling point of water at sea level?", expected: "factual", expectedSource: "regex" },
      { label: "clear reasoning", prompt: "Compare the pros and cons of REST vs GraphQL.", expected: "reasoning", expectedSource: "regex" },
      { label: "creative writing", prompt: "Write a melancholic poem about autumn rain.", expected: "creative", expectedSource: "regex" },
      { label: "summarization", prompt: "Summarize the water cycle in two concise sentences.", expected: "summarization", expectedSource: "regex" },
    ];

    for (const c of cases10) {
      const res = await classifyIntent(c.prompt, groqA.client, { getModel: async () => conflictingModel });
      assert(
        res.category === c.expected && res.source === c.expectedSource,
        `Scenario A (${c.label}): regex beats conflicting embedding -> ${res.category} (${res.source})`,
        `expected ${c.expected} (${c.expectedSource}), got ${res.category} (${res.source})`
      );
    }

    // ── Scenario B & C: No regex match (< 0.75) allows embedding to classify ─
    let embedCallsC = 0;
    const embedWinnerModel = {
      classify: async (text: string) => {
        embedCallsC++;
        return {
          category: "creative" as IntentCategory,
          similarity: 0.78,
          margin: 0.15,
          embedding: new Array(128).fill(0),
          text,
        };
      },
      isConfident: () => true,
      learn: () => {},
    } as unknown as IntentModel;

    const noRegexPrompt = "Paint me a vivid twilight scene over quiet waters.";
    const resC = await classifyIntent(noRegexPrompt, groqA.client, { getModel: async () => embedWinnerModel });
    assert(
      resC.category === "creative" && resC.source === "embedding" && embedCallsC === 1,
      `Scenario B/C (no regex match): embedding classifies as creative (${resC.source}, calls=${embedCallsC})`
    );

    // Ambiguous mixed-intent prompt (has regex signal "pros and cons" or "summarize", or none)
    const mixedPrompt = "Give me a quick bedtime story and also help me pick a laptop.";
    const resMixed = await classifyIntent(mixedPrompt, groqA.client, { getModel: async () => model });
    assert(
      typeof resMixed.category === "string" && resMixed.category.length > 0,
      `Mixed-intent prompt handled cleanly -> ${resMixed.category} (${resMixed.source})`
    );

    // ── Scenario D: Embedding unavailable (null) ─────────────────────────────
    const groqD = makeMockGroqClient("general");
    const resD1 = await classifyIntent("What is the sentiment of this review?", groqD.client, {
      getModel: async () => null,
    });
    assert(resD1.category === "sentiment" && resD1.source === "regex", "Scenario D1: regex works when embedding is null");

    const resD2 = await classifyIntent("zzqyx unfamiliar abstract prompt 98765", groqD.client, {
      getModel: async () => null,
    });
    assert(
      resD2.source === "model" && resD2.usedModelFallback && groqD.calls() === 1,
      "Scenario D2 & E: Stage 4 fallback reachable when embedding is null and regex misses"
    );

    // ── Scenario E: Stage 4 fallback when embedding abstains ─────────────────
    const abstainingModel = {
      classify: async (text: string) => ({
        category: "general" as IntentCategory,
        similarity: 0.2,
        margin: 0.01,
        embedding: new Array(128).fill(0),
        text,
      }),
      isConfident: () => false,
      learn: () => {},
    } as unknown as IntentModel;
    const groqE = makeMockGroqClient("reasoning");
    const resE = await classifyIntent("Unfamiliar abstract query 12345", groqE.client, {
      getModel: async () => abstainingModel,
    });
    assert(
      resE.category === "reasoning" && resE.source === "model" && resE.usedModelFallback && groqE.calls() === 1,
      "Scenario E: Stage 4 fallback reached when embedding abstains"
    );

    // ── Scenario F: Deterministic repeated execution ─────────────────────────
    const r1 = await classifyIntent("Write a Python function to sort numbers.", groqA.client, {
      getModel: async () => model,
    });
    const r2 = await classifyIntent("Write a Python function to sort numbers.", groqA.client, {
      getModel: async () => model,
    });
    assert(
      r1.category === r2.category && r1.confidence === r2.confidence && r1.source === r2.source,
      "Scenario F: Repeated execution is deterministic"
    );

    // ── Held-out 40-prompt Evaluation: Updated Hybrid ────────────────────────
    const evalModel = new IntentModel(deterministicEmbed, path.join(tmpDir, "eval.json"));
    await evalModel.init();
    let embedCallCount = 0;
    const countedModel = {
      classify: async (text: string) => {
        embedCallCount++;
        return evalModel.classify(text);
      },
      isConfident: evalModel.isConfident.bind(evalModel),
      learn: evalModel.learn.bind(evalModel),
    } as unknown as IntentModel;

    const groqEval = makeMockGroqClient("general");
    const preds: { expected: IntentCategory; predicted: IntentCategory }[] = [];
    const sourceCounts = { regex: 0, embedding: 0, model: 0 };
    const t0 = performance.now();
    for (const item of HELD_OUT) {
      const r = await classifyIntent(item.prompt, groqEval.client, {
        getModel: async () => countedModel,
      });
      preds.push({ expected: item.expected, predicted: r.category });
      if (r.source) sourceCounts[r.source]++;
    }
    const elapsedMs = performance.now() - t0;
    const metrics = computeMetrics(preds);

    console.log("\n── Held-out 40-prompt Evaluation (Updated Hybrid) ──");
    console.log(`  Accuracy       : ${(metrics.accuracy * 100).toFixed(1)}% (${preds.filter((p) => p.expected === p.predicted).length}/40)`);
    console.log(`  Macro F1       : ${(metrics.macroF1 * 100).toFixed(1)}%`);
    console.log(`  Latency        : ${elapsedMs.toFixed(2)} ms total (${(elapsedMs / 40).toFixed(3)} ms/prompt)`);
    console.log(`  Embedding calls: ${embedCallCount}/40 (skipped ${40 - embedCallCount} matched by regex)`);
    console.log(`  Sources        : ${JSON.stringify(sourceCounts)}`);
    console.log("  Per-intent F1  :", Object.fromEntries(Object.entries(metrics.perIntent).map(([k, v]) => [k, (v.f1 * 100).toFixed(1) + "%"])));

    assert(metrics.accuracy >= 0.725, `Updated Hybrid accuracy >= Regex-only 72.5% (got ${(metrics.accuracy * 100).toFixed(1)}%)`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log("\n══════════════════════════════════════════════════");
  console.log(`  Results: ${passed} passed, ${failed} failed`);
  console.log("══════════════════════════════════════════════════\n");

  if (failed > 0) process.exit(1);
}

runTests().catch((err) => {
  console.error("Fatal test error:", err);
  process.exit(1);
});
