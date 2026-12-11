/**
 * Kifayat — IntentModel Online Learning Safeguards Tests & Evaluation (Task 5)
 *
 * Covers Experiments A–G and 3-round held-out evaluation:
 *   A. Repeated identical prompts (30x) -> duplicate rejected, no collapse
 *   B. Similar prompt variations -> legitimate learning still occurs
 *   C. Incorrect / untrusted feedback -> rejected, centroid unchanged
 *   D. Mixed-intent / ambiguous prompts (low margin) -> rejected
 *   E. Outliers (low similarity) -> rejected from centroid learning, discovery preserved
 *   F. 50-update drift -> bounded by seed anchor + dedup
 *   G. Persistence & restart -> dedup ring buffer & seedVec survive flush + reload, no raw text
 *   + Held-out 40-prompt 3-round evaluation preserving Task 4 classifier ordering.
 *
 * Usage: npx tsx scripts/test_intentmodel_safeguards.ts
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

const stubGroq = {
  chat: {
    completions: {
      create: async () => ({
        choices: [{ message: { content: JSON.stringify({ category: "general", confidence: 0.65 }) } }],
      }),
    },
  },
} as unknown as OpenAI;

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
  let f1Sum = 0;
  for (const intent of INTENTS) {
    const tp = preds.filter((p) => p.expected === intent && p.predicted === intent).length;
    const fp = preds.filter((p) => p.expected !== intent && p.predicted === intent).length;
    const fn = preds.filter((p) => p.expected === intent && p.predicted !== intent).length;
    const p = tp + fp > 0 ? tp / (tp + fp) : 0;
    const r = tp + fn > 0 ? tp / (tp + fn) : 0;
    f1Sum += p + r > 0 ? (2 * p * r) / (p + r) : 0;
  }
  return { accuracy, macroF1: f1Sum / INTENTS.length };
}

async function runTests() {
  console.log("══════════════════════════════════════════════════");
  console.log("  Kifayat — Online Learning Safeguards Tests");
  console.log("══════════════════════════════════════════════════\n");

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "kifayat-safeguards-"));

  try {
    // ── Experiment A: Repeated identical prompts (30x) ──────────────────────
    const mA = new IntentModel(deterministicEmbed, path.join(tmpDir, "expA.json"));
    await mA.init();
    const repeatPrompt = "Write a Python function to check if a number is prime.";
    const siblingPrompt = "Create a bash script that backs up a folder every night";
    const siblingBefore = await mA.classify(siblingPrompt);
    for (let i = 0; i < 30; i++) {
      const p = await mA.classify(repeatPrompt);
      if (p) mA.learn({ ...p, similarity: 0.9 }, true);
    }
    const siblingAfter = await mA.classify(siblingPrompt);
    const statsA = mA.getLearningStats();
    assert(statsA.accepted === 1 && statsA.duplicateRejections === 29, `Exp A: 1 accepted, 29 duplicate rejections (got accepted=${statsA.accepted}, dup=${statsA.duplicateRejections})`);
    assert((siblingAfter?.similarity ?? 0) >= 0.40, `Exp A: Sibling code seed did NOT collapse (sim=${siblingBefore?.similarity.toFixed(4)} -> ${siblingAfter?.similarity.toFixed(4)})`);

    // ── Experiment B: Genuinely different variations still learn ────────────
    const mB = new IntentModel(deterministicEmbed, path.join(tmpDir, "expB.json"));
    await mB.init();
    const variations = [
      "Write a Python function to sort a list using quicksort",
      "Implement insertion sort in Python",
      "Create a bash script for automated nightly PostgreSQL backups",
      "Refactor a TypeScript React hook for debounced search",
    ];
    let acceptedB = 0;
    for (const v of variations) {
      const pv = await mB.classify(v);
      if (pv) {
        const evt = mB.learn({ ...pv, similarity: Math.max(pv.similarity, 0.55), margin: Math.max(pv.margin, 0.06) }, true);
        if (evt.accepted) acceptedB++;
      }
    }
    assert(acceptedB >= 3, `Exp B: Legitimate variations accepted (accepted=${acceptedB}/4)`);

    // ── Experiment C: Untrusted / incorrect feedback ────────────────────────
    const mC = new IntentModel(deterministicEmbed, path.join(tmpDir, "expC.json"));
    await mC.init();
    const probeC = "Write a Python function to compute Fibonacci numbers";
    const beforeC = await mC.classify(probeC);
    for (let i = 0; i < 20; i++) {
      const p = await mC.classify(`Write a story about a Python function computing Fibonacci ${i}`);
      if (p) mC.learn({ ...p, category: "creative", similarity: 0.85, margin: 0.2 }, false);
    }
    const afterC = await mC.classify(probeC);
    assert(afterC?.category === "code" && mC.getLearningStats().accepted === 0, `Exp C: Untrusted feedback rejected (accepted=0, probe stayed ${afterC?.category}, sim=${beforeC?.similarity.toFixed(4)} -> ${afterC?.similarity.toFixed(4)})`);

    // ── Experiment D: Mixed-intent / ambiguous low-margin prompts ───────────
    const mD = new IntentModel(deterministicEmbed, path.join(tmpDir, "expD.json"));
    await mD.init();
    const mixedP = await mD.classify("Write a Python function and explain pros and cons, then summarize.");
    if (mixedP) {
      const evtD = mD.learn({ ...mixedP, similarity: 0.65, margin: 0.01 }, true);
      assert(!evtD.accepted && evtD.reason === "ambiguous_margin", `Exp D: Low-margin ambiguous prompt rejected (reason=${evtD.reason})`);
    }

    // ── Experiment E: Outliers & discovery preservation ─────────────────────
    const mE = new IntentModel(deterministicEmbed, path.join(tmpDir, "expE.json"));
    await mE.init();
    const outlierP = await mE.classify("zxqvbnm qwertyuiop asdfghjkl");
    if (outlierP) {
      const evtE1 = mE.learn({ ...outlierP, similarity: 0.38, margin: 0.1 }, true);
      assert(!evtE1.accepted && evtE1.reason === "low_similarity", `Exp E1: Outlier (<0.40 sim) rejected from centroid learning (reason=${evtE1.reason})`);
      const evtE2 = mE.learn({ ...outlierP, similarity: 0.1 }, false);
      assert(!evtE2.accepted && mE.summary().discovered.length === 1, "Exp E2: Very low-fit (<0.30) still triggers cluster discovery");
    }

    // ── Experiment F: 50-update drift bounded by seed anchor ────────────────
    const mF = new IntentModel(deterministicEmbed, path.join(tmpDir, "expF.json"));
    await mF.init();
    const probeF = "Write a Python function to reverse a string";
    for (let i = 0; i < 50; i++) {
      const p = await mF.classify(`Unique creative fantasy dragon castle story ${i} token_${i * 17}`);
      if (p) mF.learn({ ...p, category: "creative", similarity: 0.7, margin: 0.15 }, true);
    }
    const afterF = await mF.classify(probeF);
    const statsF = mF.getLearningStats();
    assert(afterF?.category === "code", `Exp F: 50-update drift did NOT flip code prompt (stayed ${afterF?.category}, driftRejections=${statsF.driftRejections})`);

    // ── Experiment G: Persistence & restart (dedup survives + privacy) ──────
    const pathG = path.join(tmpDir, "expG.json");
    const mG1 = new IntentModel(deterministicEmbed, pathG);
    await mG1.init();
    const pG = await mG1.classify("UNIQUE_RESTART_SECRET_PROMPT_XYZ");
    if (pG) {
      const e1 = mG1.learn({ ...pG, similarity: 0.85, margin: 0.2 }, true);
      assert(e1.accepted, "Exp G1: Initial prompt accepted before restart");
    }
    await mG1.flush();

    const diskG = fs.readFileSync(pathG, "utf8");
    assert(!diskG.includes("UNIQUE_RESTART_SECRET_PROMPT_XYZ"), "Exp G2: Raw prompt absent from persisted JSON");

    const mG2 = new IntentModel(deterministicEmbed, pathG);
    await mG2.init();
    const pG2 = await mG2.classify("UNIQUE_RESTART_SECRET_PROMPT_XYZ");
    if (pG2) {
      const e2 = mG2.learn({ ...pG2, similarity: 0.85, margin: 0.2 }, true);
      assert(!e2.accepted && e2.reason === "duplicate", `Exp G3: Duplicate rejected AFTER restart (reason=${e2.reason})`);
    }

    // ── Held-out 40-prompt 3-round Evaluation (Task 4 ordering preserved) ───
    const evalModel = new IntentModel(deterministicEmbed, path.join(tmpDir, "eval.json"));
    await evalModel.init();

    const evalPass = async () => {
      const preds = [];
      for (const item of HELD_OUT) {
        // Use Task 4 classifyIntent on a clone/no-learn check by classifying directly or via classifyIntent
        // Note: classifyIntent calls learn(pred, false) on Stage 3, which only touches discovery, never centroids.
        const r = await classifyIntent(item.prompt, stubGroq, { getModel: async () => evalModel });
        preds.push({ expected: item.expected, predicted: r.category });
      }
      return computeMetrics(preds);
    };

    const r0 = await evalPass();
    const trainRounds: string[][] = [
      [
        "Calculate 55 * 12", "Write a Python function to reverse a linked list",
        "Write a poem about winter stars", "Summarize this article in 3 bullets",
        "Classify the sentiment of this review as positive or negative", "What is the capital of Canada?",
        "Compare the pros and cons of Docker vs VMs", "Extract all phone numbers from this text",
        "Translate hello into French", "Give me tips for time management",
      ],
      [
        "Compute the derivative of 4x^2", "Debug this TypeScript function",
        "Compose a short story about a brave knight", "Give me a TL;DR of this report",
        "Analyze the tone of this tweet", "Who invented the printing press?",
        "Explain the trade-offs between SQL and NoSQL", "Parse all emails from this log",
        "Translate thank you into Spanish", "Suggest ideas for a weekend hobby",
      ],
      [
        "Solve 9x - 3 = 24", "Implement quicksort in JavaScript",
        "Write a haiku about morning coffee", "Condense this essay into key points",
        "What is the sentiment of this feedback?", "What does HTTP stand for?",
        "Compare monolith vs microservices", "List all dates in this paragraph",
        "How do you say goodbye in German?", "Help me organize my study schedule",
      ],
    ];

    const roundMetrics = [r0];
    for (const roundPrompts of trainRounds) {
      for (const tp of roundPrompts) {
        const pred = await evalModel.classify(tp);
        if (pred) evalModel.learn(pred, true, { eligibilitySource: "verified_training_round" });
      }
      roundMetrics.push(await evalPass());
    }

    const evalStats = evalModel.getLearningStats();
    console.log("\n── Held-Out 40-Prompt 3-Round Evaluation (Task 4 + Safeguards) ──");
    roundMetrics.forEach((rm, idx) => {
      console.log(`  Round ${idx}: acc=${(rm.accuracy * 100).toFixed(1)}%, macroF1=${(rm.macroF1 * 100).toFixed(1)}%`);
    });
    console.log("  Learning stats:", evalStats);

    assert(
      roundMetrics[3].accuracy >= roundMetrics[0].accuracy,
      `Held-out accuracy did not regress across 3 safeguarded rounds (${(roundMetrics[0].accuracy * 100).toFixed(1)}% -> ${(roundMetrics[3].accuracy * 100).toFixed(1)}%)`
    );

    // Performance & observability check
    const events = mA.getLearningEvents();
    assert(
      events.length > 0 && events.every((e) => !("text" in e) && !("prompt" in e)),
      `Observability: ${events.length} structured events recorded with zero raw prompt fields`
    );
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
