/**
 * Kifayat — IntentModel Persistence Reliability Tests
 *
 * Verifies:
 *   1. A normal update persists.
 *   2. An update occurring within the 5-second throttle interval is eventually persisted.
 *   3. Explicit flush() persists pending updates immediately.
 *   4. Multiple concurrent updates are not lost.
 *   5. Multiple concurrent save requests do not corrupt the JSON file.
 *   6. A newer state cannot be overwritten by an older write.
 *   7. Failed writes leave the previous valid model file intact.
 *   8. Temporary files are cleaned up appropriately.
 *   9. Corrupt existing JSON is handled safely.
 *  10. Reloading restores the latest persisted state.
 *  11. Existing privacy protections still prevent raw prompt persistence.
 *  12. Repeated flush() calls are safe.
 *
 * Uses isolated temporary directories, a deterministic mock embedder, and
 * injected clock/throttle options (no 5-second sleeps).
 * Usage: npx tsx scripts/test_intentmodel_persistence.ts
 */

import fs from "node:fs";
import fsp from "node:fs/promises";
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

function listTmpFiles(dir: string): string[] {
  return fs.readdirSync(dir).filter((f) => f.endsWith(".tmp"));
}

async function runTests() {
  console.log("══════════════════════════════════════════════════");
  console.log("  Kifayat — IntentModel Persistence Tests");
  console.log("══════════════════════════════════════════════════\n");

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "kifayat-persist-"));

  try {
    // ── 1 & 3 & 10 & 12: Normal update, explicit flush, reload, repeated flush ──
    const path1 = path.join(tmpDir, "nested", "dir", "model1.json");
    let clock = 1000;
    const model1 = new IntentModel(mockEmbed, path1, {
      saveThrottleMs: 5000,
      now: () => clock,
    });
    await model1.init();
    assert(fs.existsSync(path1), "1a. Init creates missing nested directories and persists state");

    const pred1 = await model1.classify("Write a Python function to reverse a list");
    assert(pred1 !== null, "1b. Classification succeeds");
    if (pred1) {
      clock += 6000; // past throttle window -> triggers immediate async write
      model1.learn({ ...pred1, similarity: 0.85 }, true);
    }
    await model1.flush();
    await model1.flush(); // repeated flush
    assert(true, "3 & 12. Explicit and repeated flush() calls succeed safely");

    const reloaded1 = new IntentModel(mockEmbed, path1);
    await reloaded1.init();
    const codeObs = reloaded1.summary().intents.find((i) => i.intent === pred1?.category)?.observations;
    const expectedObs = (SEEDS[pred1!.category].length) + 1;
    assert(codeObs === expectedObs, `1 & 10. Normal update persisted and restored on reload (${codeObs} === ${expectedObs})`);

    // ── 2. Update within 5s throttle interval eventually persists ─────────────
    const path2 = path.join(tmpDir, "model2.json");
    let clock2 = 1000;
    const model2 = new IntentModel(mockEmbed, path2, {
      saveThrottleMs: 50, // short real timer representing the throttle window
      now: () => clock2,
    });
    await model2.init();
    const p2 = await model2.classify("zqxwvut throttled outlier cluster");
    if (p2) {
      clock2 += 10; // within 50ms throttle window!
      model2.learn({ ...p2, similarity: 0.1 }, false);
    }
    // Wait just past the 50ms deferred timer
    await new Promise((r) => setTimeout(r, 120));
    const disk2 = JSON.parse(fs.readFileSync(path2, "utf8"));
    assert(
      disk2.discovered.length === 1,
      `2. Throttled update within window was eventually persisted by deferred timer (discovered=${disk2.discovered.length})`
    );

    // ── 4, 5, 6: Concurrent updates & ordering (A writes, B+C mutate mid-write) ─
    const path3 = path.join(tmpDir, "model3.json");
    let clock3 = 1000;
    const model3 = new IntentModel(mockEmbed, path3, {
      saveThrottleMs: 0, // every learn() triggers write immediately
      now: () => clock3,
    });
    await model3.init();

    // Intercept fsp.rename briefly to pause Update A mid-flight while B and C mutate state
    const origRename = fsp.rename.bind(fsp);
    let releaseFirstRename!: () => void;
    let firstRenameStarted!: () => void;
    const firstRenameStartedPromise = new Promise<void>((r) => (firstRenameStarted = r));
    const firstRenameGate = new Promise<void>((r) => (releaseFirstRename = r));
    let renameCalls = 0;

    (fsp as { rename: typeof fsp.rename }).rename = async (oldP, newP) => {
      renameCalls++;
      if (renameCalls === 1) {
        firstRenameStarted();
        await firstRenameGate;
      }
      return origRename(oldP, newP);
    };

    try {
      const pA = await model3.classify("outlier_alpha_111");
      const pB = await model3.classify("outlier_beta_222");
      const pC = await model3.classify("outlier_gamma_333");

      // Trigger Update A write
      if (pA) model3.learn({ ...pA, similarity: 0.1 }, false);
      await firstRenameStartedPromise;

      // While A is mid-write, apply Updates B and C (and trigger overlapping saves)
      if (pB) model3.learn({ ...pB, similarity: 0.1 }, false);
      if (pC) model3.learn({ ...pC, similarity: 0.1 }, false);

      // Release Update A's rename
      releaseFirstRename();
      await model3.flush();
    } finally {
      (fsp as { rename: typeof fsp.rename }).rename = origRename;
    }

    const disk3Raw = fs.readFileSync(path3, "utf8");
    const disk3 = JSON.parse(disk3Raw);
    assert(
      disk3.discovered.length === 3,
      `4, 5, 6. Concurrent updates A, B, C all persisted without stale overwrite or JSON corruption (discovered=${disk3.discovered.length})`
    );
    assert(
      !disk3Raw.includes("outlier_alpha_111") &&
        !disk3Raw.includes("outlier_beta_222") &&
        !disk3Raw.includes("outlier_gamma_333"),
      "11. Privacy preserved: raw prompt text absent from persisted JSON"
    );
    assert(listTmpFiles(tmpDir).length === 0, "8a. Zero leftover .tmp files after concurrent writes");

    // ── 7 & 8: Failed write leaves previous valid file intact & cleans up tmp ─
    const prevContent = fs.readFileSync(path3, "utf8");
    const pFail = await model3.classify("outlier_delta_fail_444");
    if (pFail) {
      // Force failure during rename
      (fsp as { rename: typeof fsp.rename }).rename = async () => {
        throw new Error("SIMULATED_EACCES_RENAME_FAILURE");
      };
      let threw = false;
      try {
        model3.learn({ ...pFail, similarity: 0.1 }, false);
        await model3.flush();
      } catch (err) {
        threw = String(err).includes("SIMULATED_EACCES_RENAME_FAILURE");
      } finally {
        (fsp as { rename: typeof fsp.rename }).rename = origRename;
      }
      assert(threw, "7a. flush() propagates write failure error");
    }

    const afterFailContent = fs.readFileSync(path3, "utf8");
    assert(afterFailContent === prevContent, "7b. Failed write leaves previous valid model file intact");
    assert(listTmpFiles(tmpDir).length === 0, "8b. Failed write cleans up temporary file");

    // Recovery after failure: subsequent flush succeeds
    await model3.flush();
    const afterRecover = JSON.parse(fs.readFileSync(path3, "utf8"));
    assert(afterRecover.discovered.length === 4, "7c. Subsequent flush recovers cleanly after failed write");

    // ── 9. Corrupt existing JSON handled safely ─────────────────────────────
    const corruptPath = path.join(tmpDir, "corrupt.json");
    fs.writeFileSync(corruptPath, "{broken_json");
    const corruptModel = new IntentModel(mockEmbed, corruptPath);
    await corruptModel.init();
    const repaired = JSON.parse(fs.readFileSync(corruptPath, "utf8"));
    assert(
      repaired.version === 1 && Object.keys(repaired.intents).length === Object.keys(SEEDS).length,
      "9. Corrupt existing JSON safely falls back to seed init and overwrites with valid JSON"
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
