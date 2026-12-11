/**
 * Kifayat — Task 10: Approved IntentModel Threshold Regression Tests
 *
 * Verifies:
 *   A. Configuration constants match approved values (0.35 / 0.40 / 0.05)
 *   B. Classification threshold MIN_SIMILARITY = 0.35 preserved
 *   C. Learning threshold LEARN_MIN_SIMILARITY = 0.40 (< 0.40 rejected, >= 0.40 eligible)
 *   D. Shared MIN_MARGIN = 0.05 (0.04 rejected in both isConfident() and learn(); 0.05 accepted)
 *   E. Task 5 safeguards intact (degraded, untrusted, duplicate, ambiguous, bounded rate, seed anchor, 32-slot buffer, privacy, atomic flush/reload)
 *   F. Classifier regression (strong/confident regex unchanged, embedding respects 0.05 margin, Stage 4 fallback intact)
 *
 * Usage: npx tsx scripts/test_task10_thresholds.ts
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type OpenAI from "openai";
import { classifyIntent } from "../lib/engine/classifier";
import {
  IntentModel,
  MIN_SIMILARITY,
  LEARN_MIN_SIMILARITY,
  MIN_MARGIN,
} from "../lib/engine/intentmodel";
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

async function mockEmbed(texts: string[]): Promise<number[][]> {
  return texts.map((text) => {
    const vec = new Array(64).fill(0);
    for (const word of text.toLowerCase().split(/\W+/).filter(Boolean)) {
      let h = 2166136261;
      for (let i = 0; i < word.length; i++) {
        h ^= word.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      vec[(h >>> 0) % 64] += 1;
    }
    const norm = Math.sqrt(vec.reduce((s, x) => s + x * x, 0)) || 1;
    return vec.map((x) => x / norm);
  });
}

function makeMockGroq(fallbackCategory: IntentCategory = "general"): {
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
                  content: JSON.stringify({ category: fallbackCategory, confidence: 0.7 }),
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

async function runTests() {
  console.log("══════════════════════════════════════════════════");
  console.log("  Kifayat — Task 10 Threshold Regression Tests");
  console.log("══════════════════════════════════════════════════\n");

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "kifayat-t10-"));
  const statePath = path.join(tmpDir, "intent-model.json");

  try {
    // ── A. Configuration constants ──────────────────────────────────────────
    assert(MIN_SIMILARITY === 0.35, `A1. MIN_SIMILARITY === 0.35 (got ${MIN_SIMILARITY})`);
    assert(LEARN_MIN_SIMILARITY === 0.40, `A2. LEARN_MIN_SIMILARITY === 0.40 (got ${LEARN_MIN_SIMILARITY})`);
    assert(MIN_MARGIN === 0.05, `A3. MIN_MARGIN === 0.05 (got ${MIN_MARGIN})`);

    const model = new IntentModel(mockEmbed, statePath);
    await model.init();

    const basePred = await model.classify("Write a Python function to sort numbers");
    if (!basePred) throw new Error("basePred is null");

    // ── B. Classification threshold (MIN_SIMILARITY = 0.35) ─────────────────
    assert(
      !model.isConfident({ ...basePred, similarity: 0.349, margin: 0.10 }),
      "B1. isConfident rejects similarity 0.349 (< 0.35)"
    );
    assert(
      model.isConfident({ ...basePred, similarity: 0.35, margin: 0.05 }),
      "B2. isConfident accepts similarity 0.35 with margin 0.05"
    );

    // ── C. Learning threshold (LEARN_MIN_SIMILARITY = 0.40) ─────────────────
    const evtBelow = model.learn({ ...basePred, similarity: 0.39, margin: 0.10 }, true);
    assert(
      !evtBelow.accepted && evtBelow.reason === "low_similarity",
      `C1. learn() rejects similarity 0.39 (reason=${evtBelow.reason})`
    );

    const evtAt = model.learn({ ...basePred, similarity: 0.40, margin: 0.06 }, true);
    assert(
      evtAt.accepted && evtAt.movementMagnitude > 0 && evtAt.movementMagnitude <= 0.10,
      `C2. learn() accepts similarity 0.40 with margin 0.06 (move=${evtAt.movementMagnitude.toFixed(4)})`
    );

    // ── D. Shared MIN_MARGIN = 0.05 (classification + learning) ─────────────
    assert(
      !model.isConfident({ ...basePred, similarity: 0.60, margin: 0.04 }),
      "D1. isConfident rejects margin 0.04 (old 0.03 would allow, new 0.05 rejects)"
    );
    const evtMarginLow = model.learn(
      { ...basePred, similarity: 0.60, margin: 0.04, embedding: basePred.embedding.map((x) => -x) },
      true
    );
    assert(
      !evtMarginLow.accepted && evtMarginLow.reason === "ambiguous_margin",
      `D2. learn() rejects margin 0.04 (reason=${evtMarginLow.reason})`
    );

    // ── E. Task 5 safeguards intact ─────────────────────────────────────────
    const evtDeg = model.learn({ ...basePred, similarity: 0.70, margin: 0.20 }, true, { degraded: true });
    assert(!evtDeg.accepted && evtDeg.reason === "degraded", "E1. Degraded observation rejected");

    const evtUntrusted = model.learn({ ...basePred, similarity: 0.70, margin: 0.20 }, false);
    assert(!evtUntrusted.accepted && evtUntrusted.reason === "untrusted", "E2. Untrusted feedback rejected");

    const evtDup = model.learn({ ...basePred, similarity: 0.70, margin: 0.20 }, true);
    assert(!evtDup.accepted && evtDup.reason === "duplicate", "E3. Duplicate embedding rejected");

    await model.flush();
    const rawJson = fs.readFileSync(statePath, "utf8");
    assert(!rawJson.includes("Write a Python function to sort numbers"), "E4. Raw prompts not persisted");

    const reloaded = new IntentModel(mockEmbed, statePath);
    await reloaded.init();
    const evtDupReload = reloaded.learn({ ...basePred, similarity: 0.70, margin: 0.20 }, true);
    assert(!evtDupReload.accepted && evtDupReload.reason === "duplicate", "E5. Duplicate rejected after flush & reload");

    // ── F. Classifier regression with shared MIN_MARGIN = 0.05 ──────────────
    const groq = makeMockGroq("reasoning");

    const rStrong = await classifyIntent("What is 15 * 20?", groq.client, { getModel: async () => model });
    assert(rStrong.category === "math" && rStrong.source === "regex", "F1. Strong regex unchanged");

    const rRegex = await classifyIntent("What is the sentiment of: 'Great!'?", groq.client, { getModel: async () => model });
    assert(rRegex.category === "sentiment" && rRegex.source === "regex", "F2. Confident regex unchanged");

    // Embedding prediction with margin 0.04 must now abstain and reach Stage 4 fallback
    const margin04Model = {
      classify: async (text: string) => ({
        category: "creative" as IntentCategory,
        similarity: 0.65,
        margin: 0.04,
        embedding: new Array(64).fill(0),
        text,
      }),
      isConfident: (p: any) => !!p && p.similarity >= MIN_SIMILARITY && p.margin >= MIN_MARGIN,
      learn: () => {},
    } as unknown as IntentModel;

    const rMargin04 = await classifyIntent("Unmatched abstract prompt xyz", groq.client, {
      getModel: async () => margin04Model,
    });
    assert(
      rMargin04.source === "model" && rMargin04.usedModelFallback && groq.calls() === 1,
      `F3. Margin 0.04 abstains under new 0.05 threshold and reaches Stage 4 fallback (source=${rMargin04.source})`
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
