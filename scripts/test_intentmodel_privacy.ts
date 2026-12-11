/**
 * Kifayat — IntentModel Privacy Regression Tests
 *
 * Verifies:
 *   1. New prompts can still be classified via IntentModel.
 *   2. Centroid learning (online drift) still works.
 *   3. Unsupervised cluster discovery still works.
 *   4. Raw prompt text is NOT included in serialized model state.
 *   5. Distinctive test phrases / secret-like strings cannot be found in persisted JSON.
 *   6. Legacy state files containing `example` or extra fields are sanitized on load
 *      while preserving valid centroids, counts, and discovered clusters.
 *   7. Reloading sanitized state preserves classification and learning functionality.
 *   8. Multiple prompts do not leak raw text through alternate persistence paths.
 *   9. Malformed legacy state is handled safely without crashing.
 *
 * Uses isolated temporary directories and a deterministic mock embedder (no API/model download).
 * Usage: npx tsx scripts/test_intentmodel_privacy.ts
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { IntentModel, SEEDS } from "../lib/engine/intentmodel";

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
 * Deterministic 32-dim bag-of-words hashed embedder.
 * Gives high similarity for shared vocabulary and low similarity for disjoint tokens.
 */
async function mockEmbed(texts: string[]): Promise<number[][]> {
  return texts.map((text) => {
    const vec = new Array(32).fill(0);
    for (const word of text.toLowerCase().split(/\W+/).filter(Boolean)) {
      let h = 0;
      for (let i = 0; i < word.length; i++) {
        h = (h * 31 + word.charCodeAt(i)) >>> 0;
      }
      vec[h % 32] += 1;
    }
    const norm = Math.sqrt(vec.reduce((s, x) => s + x * x, 0)) || 1;
    return vec.map((x) => x / norm);
  });
}

async function runTests() {
  console.log("══════════════════════════════════════════════════");
  console.log("  Kifayat — IntentModel Privacy Regression Tests");
  console.log("══════════════════════════════════════════════════\n");

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "kifayat-privacy-"));
  const statePath = path.join(tmpDir, "intent-model.json");

  try {
    // ── 1. Init & Classification ────────────────────────────────────────────
    const model = new IntentModel(mockEmbed, statePath);
    await model.init();

    assert(fs.existsSync(statePath), "Init creates state file in isolated temp dir");

    const pred = await model.classify("Write a Python function to sort an array");
    assert(pred !== null, "Classifies a new prompt");
    assert(typeof pred?.category === "string" && pred.category.length > 0, `Produces valid category (${pred?.category})`);

    // ── 2. Centroid Learning ────────────────────────────────────────────────
    if (pred) {
      const beforeObs = model.summary().intents.find((i) => i.intent === pred.category)?.observations ?? 0;
      model.learn({ ...pred, similarity: 0.8 }, true);
      const afterObs = model.summary().intents.find((i) => i.intent === pred.category)?.observations ?? 0;
      assert(afterObs === beforeObs + 1, `Centroid learning increments observation count (${beforeObs} -> ${afterObs})`);
    }

    // ── 3. Cluster Discovery + Multiple Prompts + No Raw Text Leakage ───────
    const secretPhrases = [
      "UNIQUE_SECRET_PHRASE_ALPHA_sk-proj-999999",
      "CONFIDENTIAL_USER_TOKEN_BETA_password123",
      "PRIVATE_PII_GAMMA_john.doe@example.org",
    ];

    for (const phrase of secretPhrases) {
      const p = await model.classify(phrase);
      assert(p !== null, `Processed prompt "${phrase.slice(0, 24)}..."`);
      if (p) {
        // Force low similarity so discover() branch executes
        model.learn({ ...p, similarity: 0.1 }, false);
      }
    }

    const summary = model.summary();
    assert(summary.discovered.length >= 1, `Cluster discovery created ${summary.discovered.length} cluster(s)`);
    assert(
      summary.discovered.every((d) => !("example" in d)),
      "summary() discovered entries contain no `example` field"
    );

    // Wait past SAVE_EVERY_MS (5000ms) and trigger a save via learn() to test real persistence
    console.log("  ...waiting 5.1s to trigger throttled IntentModel disk save...");
    await new Promise((r) => setTimeout(r, 5100));
    const triggerPred = await model.classify("EXTRA_TRIGGER_PHRASE_DELTA_98765");
    if (triggerPred) {
      model.learn({ ...triggerPred, similarity: 0.1 }, false);
    }

    const rawDiskJson = fs.readFileSync(statePath, "utf8");
    const parsedDisk = JSON.parse(rawDiskJson);

    assert(Array.isArray(parsedDisk.discovered) && parsedDisk.discovered.length >= 1, "Persisted state contains discovered clusters");
    for (const c of parsedDisk.discovered) {
      assert(!("example" in c), `Persisted cluster ${c.id} has no \`example\` property`);
      const keys = Object.keys(c).sort().join(",");
      assert(keys === "id,n,vec", `Persisted cluster ${c.id} only has allowed keys (got: ${keys})`);
    }
    for (const phrase of [...secretPhrases, "EXTRA_TRIGGER_PHRASE_DELTA_98765"]) {
      assert(!rawDiskJson.includes(phrase), `Persisted JSON does NOT contain "${phrase.slice(0, 26)}..."`);
    }

    // ── 4. Legacy State Migration & Cleanup ─────────────────────────────────
    const legacyPath = path.join(tmpDir, "legacy-intent-model.json");
    const legacyState = JSON.parse(rawDiskJson);
    legacyState.intents.code.extraLeakyField = "LEAKED_INTENT_TEXT";
    legacyState.discovered.push({
      id: "legacy-cluster-1",
      vec: new Array(32).fill(1 / Math.sqrt(32)),
      n: 7,
      example: "LEGACY_RAW_USER_PROMPT_SHOULD_BE_REMOVED",
      extraLegacyField: "ALSO_REMOVE_ME",
    });
    fs.writeFileSync(legacyPath, JSON.stringify(legacyState));

    const migratedModel = new IntentModel(mockEmbed, legacyPath);
    await migratedModel.init();

    const migratedDiskRaw = fs.readFileSync(legacyPath, "utf8");
    const migratedDisk = JSON.parse(migratedDiskRaw);
    const preservedCluster = migratedDisk.discovered.find((d: { id: string }) => d.id === "legacy-cluster-1");

    assert(!!preservedCluster, "Legacy discovered cluster was preserved during migration");
    assert(preservedCluster?.n === 7, `Legacy cluster count preserved (got ${preservedCluster?.n})`);
    assert(!migratedDiskRaw.includes("LEGACY_RAW_USER_PROMPT_SHOULD_BE_REMOVED"), "Legacy `example` field scrubbed from disk");
    assert(!migratedDiskRaw.includes("ALSO_REMOVE_ME"), "Unexpected extra cluster field scrubbed from disk");
    assert(!migratedDiskRaw.includes("LEAKED_INTENT_TEXT"), "Unexpected extra intent field scrubbed from disk");

    // ── 5. Reloading Sanitized State Preserves Functionality ────────────────
    const reloadedModel = new IntentModel(mockEmbed, legacyPath);
    await reloadedModel.init();
    const reloadedPred = await reloadedModel.classify("Calculate the square root of 2025.");
    assert(reloadedPred !== null, "Reloaded sanitized model classifies prompts");
    assert(
      reloadedModel.summary().discovered.some((d) => d.id === "legacy-cluster-1" && d.size === 7),
      "Reloaded sanitized model preserves migrated cluster metadata"
    );

    // ── 6. Malformed Legacy State Handling ──────────────────────────────────
    const corruptPath = path.join(tmpDir, "corrupt-intent-model.json");
    fs.writeFileSync(corruptPath, "{ not valid json !!!");
    const corruptModel = new IntentModel(mockEmbed, corruptPath);
    await corruptModel.init();
    assert(
      corruptModel.summary().intents.length === Object.keys(SEEDS).length,
      "Malformed legacy JSON safely falls back to seed initialization"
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
