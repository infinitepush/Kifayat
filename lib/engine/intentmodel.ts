/**
 * Kifayat Engine — Intent Model (embedding classifier + online unsupervised learning)
 *
 * WHAT THIS IS
 *  1. A semantic intent classifier. Each intent has a centroid = the mean
 *     all-MiniLM-L6-v2 embedding of a few seed prompts. A new prompt is assigned to
 *     the nearest centroid (cosine similarity). Because it compares MEANING, not
 *     keywords, "Write a horror story full of dread" is creative, not code.
 *  2. An online, unsupervised learner that keeps training as prompts arrive:
 *     - Centroid drift: when the prediction is trustworthy, the winning centroid is
 *       nudged toward the new prompt (running mean, capped so it never freezes).
 *     - Cluster discovery: prompts that fit NO intent well are grouped by
 *       "leader clustering" (join the nearest discovered cluster, else start a new
 *       one). These clusters show what users ask that the seven categories miss.
 *
 * HONEST LIMITS
 *  - Thresholds below are starting values. Tune them with `npm run eval`.
 *  - Self-training can reinforce its own mistakes; the caller should only call
 *    learn() when an independent signal (regex) agrees. Centroids move slowly.
 *  - State is a JSON file on local disk. On hosts with ephemeral disks (e.g. Render
 *    free tier) it resets on redeploy; seeds are rebuilt automatically.
 */

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type { IntentCategory } from "./types";
import { getEmbedder, cosine } from "./embedder";

export type EmbedFn = (texts: string[]) => Promise<number[][]>;

// ---------------------------------------------------------------------------
// Tunables
// ---------------------------------------------------------------------------
export const MIN_SIMILARITY = 0.35; // below this the model abstains
export const MIN_MARGIN = 0.05; // best minus second best; below this it abstains / rejects ambiguous learning
export const LEARN_MIN_SIMILARITY = 0.40; // only drift a centroid when this confident
const DISCOVER_BELOW = 0.3; // fits no intent -> candidate for a discovered cluster
const DISCOVER_JOIN = 0.6; // similarity needed to join an existing discovered cluster
const MAX_DISCOVERED = 50;
const COUNT_CAP = 200; // bounds the running-mean window so centroids keep adapting
const SAVE_EVERY_MS = 5000;
const NEAR_DUPLICATE_SIMILARITY = 0.95; // embedding cosine >= this is treated as duplicate/near-duplicate
const MAX_RECENT_EMBEDDINGS = 32; // bounded ring buffer for privacy-safe dedup across restarts
const MAX_LEARNING_RATE = 0.05; // cap per-update weight so early classes (n=5) cannot swing abruptly
const MIN_EFFECTIVE_N = 19; // ensures alpha <= 1 / (19 + 1) = 0.05
const MIN_SEED_ANCHOR_COSINE = 0.75; // prevents cumulative centroid drift away from seed intent
const MAX_LEARNING_EVENTS = 100;

// ---------------------------------------------------------------------------
// Seed prompts (labelled examples that define each intent)
// ---------------------------------------------------------------------------
export const SEEDS: Record<IntentCategory, string[]> = {
  math: [
    "What is 847 * 23 + 1500?",
    "Calculate the square root of 2025.",
    "What is 15% of 240?",
    "Solve for x: 3x + 7 = 28",
    "Find the derivative of x^3 + 2x",
    "How many ways can 5 people sit in a row?",
    "Convert 72 kilometres to miles",
    "Is 91 a prime number?",
  ],
  code: [
    "Write a Python function to check if a number is prime.",
    "Write a TypeScript function that debounces a callback by N milliseconds.",
    "Fix the bug in this JavaScript function that returns undefined",
    "Implement binary search in Java",
    "Write a SQL query to find the top 5 customers by revenue",
    "Refactor this React component to use hooks",
    "Create a bash script that backs up a folder every night",
    "Explain what this code does and why it throws an error",
  ],
  creative: [
    "Write a haiku about optimization.",
    "Write a horror story about an abandoned hospital, full of dread and loss",
    "Write a poem about the sea at night",
    "Write a short story about a lighthouse keeper who feels desperately lonely",
    "Compose a heartfelt letter from a soldier to his mother",
    "Describe a haunted house so the reader feels terror in the dark",
    "Write a funny limerick about a cat who hates Mondays",
    "Write a dramatic monologue for a villain who has lost everything",
  ],
  summarization: [
    "Summarize the concept of entropy in thermodynamics in 2 sentences.",
    "Give me a brief summary of how transformers work in machine learning.",
    "TL;DR of the following article:",
    "Condense this paragraph into three key points",
    "Summarize the main arguments of this essay",
    "Give me an overview of the causes of World War I",
  ],
  sentiment: [
    "What is the sentiment of this review: 'The product broke after one day.'",
    "Sentiment of: 'Absolutely fantastic service! Exceeded all my expectations.'",
    "Is this tweet positive, negative or neutral?",
    "Classify the tone of this customer email",
    "Analyze the sentiment of the following comments",
    "Does this review sound happy or angry?",
  ],
  factual: [
    "What is the capital of Australia?",
    "Who invented the telephone?",
    "What does HTTP stand for?",
    "When was the Constitution signed?",
    "What is the speed of light?",
    "How tall is Mount Everest?",
    "Define machine learning.",
    "Who was the first person to walk on the moon?",
  ],
  reasoning: [
    "Compare the pros and cons of SQLite vs PostgreSQL for a portfolio project.",
    "Explain why recursion can be dangerous if not handled carefully.",
    "Should a startup build or buy its authentication system? Think it through.",
    "If all bloops are razzies and all razzies are lazzies, are all bloops lazzies?",
    "Analyze the trade-offs between microservices and a monolith",
    "Walk through step by step why the sky appears blue",
  ],
  extraction: [
    "Extract all email addresses from the following text",
    "List all the dates mentioned in this paragraph",
    "Pull out the names of people and companies from the article below",
    "Find all phone numbers in this document",
    "Parse this log and return the error codes as JSON",
  ],
  translation: [
    "Translate 'Good morning, how are you?' into French",
    "Translate this paragraph to Spanish",
    "How do you say 'thank you very much' in Japanese?",
    "Translate the following sentence from Hindi to English",
    "Give me the German translation of this email",
  ],
  general: [
    "What are three good practices for writing clean code?",
    "Give me tips for staying focused while studying",
    "How can I improve my public speaking?",
    "What should I consider when choosing a laptop?",
    "Help me plan a weekend trip to Goa",
    "Suggest some names for my new bakery",
  ],
};

const INTENTS = Object.keys(SEEDS) as IntentCategory[];

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
interface Centroid {
  vec: number[];
  n: number;
  seedVec?: number[];
}
export interface DiscoveredCluster {
  id: string;
  vec: number[];
  n: number;
}
interface ModelState {
  version: 1;
  intents: Record<string, Centroid>;
  discovered: DiscoveredCluster[];
  recentEmbeddings?: number[][];
}

export type LearningRejectionReason =
  | "untrusted"
  | "degraded"
  | "low_similarity"
  | "ambiguous_margin"
  | "duplicate"
  | "drift_bound_exceeded";

export interface LearningEvent {
  timestamp: number;
  accepted: boolean;
  reason?: LearningRejectionReason;
  intent: IntentCategory;
  similarity: number;
  margin: number;
  movementMagnitude: number;
  prevObservations: number;
  newObservations: number;
  isDuplicate: boolean;
  eligibilitySource: string;
}

export interface LearnOptions {
  degraded?: boolean;
  eligibilitySource?: string;
}

export interface LearningStats {
  accepted: number;
  rejected: number;
  duplicateRejections: number;
  outlierRejections: number;
  untrustedRejections: number;
  ambiguousRejections: number;
  driftRejections: number;
  degradedRejections: number;
}

export interface IntentPrediction {
  category: IntentCategory;
  similarity: number;
  margin: number;
  embedding: number[];
  text: string;
}

function normalize(v: number[]): number[] {
  let s = 0;
  for (const x of v) s += x * x;
  const n = Math.sqrt(s) || 1;
  return v.map((x) => x / n);
}

function meanVec(vs: number[][]): number[] {
  const out = new Array(vs[0].length).fill(0);
  for (const v of vs) for (let i = 0; i < v.length; i++) out[i] += v[i];
  return normalize(out.map((x) => x / vs.length));
}

function l2Distance(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    sum += d * d;
  }
  return Math.sqrt(sum);
}

export interface IntentModelOptions {
  saveThrottleMs?: number;
  now?: () => number;
}

export class IntentModel {
  private state: ModelState = { version: 1, intents: {}, discovered: [], recentEmbeddings: [] };
  private lastSave: number | null = null;
  private dirty = false;
  private stateVersion = 0;
  private persistedVersion = 0;
  private writeInFlight: Promise<void> | null = null;
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly saveThrottleMs: number;
  private readonly now: () => number;
  private learningEvents: LearningEvent[] = [];
  private learningStats: LearningStats = {
    accepted: 0,
    rejected: 0,
    duplicateRejections: 0,
    outlierRejections: 0,
    untrustedRejections: 0,
    ambiguousRejections: 0,
    driftRejections: 0,
    degradedRejections: 0,
  };

  constructor(
    private embed: EmbedFn,
    private statePath: string | null,
    options?: IntentModelOptions
  ) {
    this.saveThrottleMs = options?.saveThrottleMs ?? SAVE_EVERY_MS;
    this.now = options?.now ?? Date.now;
  }

  /** Load saved state, or build centroids from the seed prompts. */
  async init(): Promise<void> {
    const loaded = this.load();
    if (loaded) {
      this.state = loaded.state;
      if (loaded.migrated) {
        this.stateVersion++;
        this.dirty = true;
        await this.flush();
      } else {
        this.persistedVersion = this.stateVersion;
        this.dirty = false;
      }
      return;
    }
    for (const intent of INTENTS) {
      const vecs = await this.embed(SEEDS[intent]);
      const seedMean = meanVec(vecs);
      this.state.intents[intent] = {
        vec: seedMean,
        seedVec: seedMean,
        n: SEEDS[intent].length,
      };
    }
    this.stateVersion++;
    this.dirty = true;
    await this.flush();
  }

  async classify(text: string): Promise<IntentPrediction | null> {
    const t = text?.trim();
    if (!t) return null;
    const [emb] = await this.embed([t.slice(0, 1000)]);
    const scored = INTENTS.map((i) => ({
      intent: i,
      sim: cosine(emb, this.state.intents[i].vec),
    })).sort((a, b) => b.sim - a.sim);
    const best = scored[0];
    const second = scored[1];
    return {
      category: best.intent,
      similarity: best.sim,
      margin: best.sim - second.sim,
      embedding: emb,
      text: t,
    };
  }

  /** True if the prediction is decisive enough to act on. */
  isConfident(p: IntentPrediction | null): p is IntentPrediction {
    return !!p && p.similarity >= MIN_SIMILARITY && p.margin >= MIN_MARGIN;
  }

  /**
   * Online training step with privacy-safe deduplication, eligibility gating,
   * bounded centroid movement, outlier protection, and structured observability.
   */
  learn(
    p: IntentPrediction,
    trusted: boolean,
    options?: LearnOptions
  ): LearningEvent {
    const eligibilitySource =
      options?.eligibilitySource ?? (trusted ? "trusted_signal" : "unverified");
    const c = this.state.intents[p.category];
    const prevObs = c.n;

    const recordEvent = (
      accepted: boolean,
      movementMagnitude: number,
      newObservations: number,
      isDuplicate: boolean,
      reason?: LearningRejectionReason
    ): LearningEvent => {
      const evt: LearningEvent = {
        timestamp: this.now(),
        accepted,
        ...(reason ? { reason } : {}),
        intent: p.category,
        similarity: p.similarity,
        margin: p.margin,
        movementMagnitude,
        prevObservations: prevObs,
        newObservations,
        isDuplicate,
        eligibilitySource,
      };
      this.learningEvents.push(evt);
      if (this.learningEvents.length > MAX_LEARNING_EVENTS) {
        this.learningEvents.shift();
      }
      if (accepted) {
        this.learningStats.accepted++;
      } else {
        this.learningStats.rejected++;
        if (reason === "duplicate") this.learningStats.duplicateRejections++;
        else if (reason === "low_similarity") this.learningStats.outlierRejections++;
        else if (reason === "untrusted") this.learningStats.untrustedRejections++;
        else if (reason === "ambiguous_margin") this.learningStats.ambiguousRejections++;
        else if (reason === "drift_bound_exceeded") this.learningStats.driftRejections++;
        else if (reason === "degraded") this.learningStats.degradedRejections++;
      }
      return evt;
    };

    // 1. Reject degraded executions
    if (options?.degraded) {
      return recordEvent(false, 0, prevObs, false, "degraded");
    }

    // 2. Unverified predictions cannot update centroids; low-fit prompts may enter discovery
    if (!trusted) {
      if (p.similarity < DISCOVER_BELOW) {
        this.discover(p);
        this.stateVersion++;
        this.dirty = true;
        this.save(false);
      }
      return recordEvent(false, 0, prevObs, false, "untrusted");
    }

    // 3. Outlier protection: reject observations too dissimilar to the target centroid
    if (p.similarity < LEARN_MIN_SIMILARITY) {
      if (p.similarity < DISCOVER_BELOW) {
        this.discover(p);
        this.stateVersion++;
        this.dirty = true;
        this.save(false);
      }
      return recordEvent(false, 0, prevObs, false, "low_similarity");
    }

    // 4. Ambiguity / mixed-intent protection
    if (p.margin < MIN_MARGIN) {
      return recordEvent(false, 0, prevObs, false, "ambiguous_margin");
    }

    // 5. Privacy-safe near-duplicate detection in embedding space
    const recent = this.state.recentEmbeddings ?? [];
    const isDuplicate = recent.some(
      (prevEmb) => cosine(p.embedding, prevEmb) >= NEAR_DUPLICATE_SIMILARITY
    );
    if (isDuplicate) {
      return recordEvent(false, 0, prevObs, true, "duplicate");
    }

    // 6. Bounded centroid update + seed anchor drift guard
    const effectiveN = Math.min(Math.max(c.n, MIN_EFFECTIVE_N), COUNT_CAP);
    const alpha = Math.min(MAX_LEARNING_RATE, 1 / (effectiveN + 1));
    const candidate = normalize(
      c.vec.map((x, i) => (1 - alpha) * x + alpha * p.embedding[i])
    );

    const anchor = c.seedVec ?? c.vec;
    if (cosine(candidate, anchor) < MIN_SEED_ANCHOR_COSINE) {
      return recordEvent(false, 0, prevObs, false, "drift_bound_exceeded");
    }

    const movement = l2Distance(c.vec, candidate);
    if (!c.seedVec) c.seedVec = c.vec;
    c.vec = candidate;
    c.n = Math.min(c.n + 1, COUNT_CAP);

    // Record embedding in bounded ring buffer for persistent dedup
    recent.push(p.embedding);
    if (recent.length > MAX_RECENT_EMBEDDINGS) {
      recent.shift();
    }
    this.state.recentEmbeddings = recent;

    this.stateVersion++;
    this.dirty = true;
    this.save(false);

    return recordEvent(true, movement, c.n, false);
  }

  getLearningEvents(): LearningEvent[] {
    return [...this.learningEvents];
  }

  getLearningStats(): LearningStats {
    return { ...this.learningStats };
  }

  private discover(p: IntentPrediction): void {
    let best: DiscoveredCluster | null = null;
    let bestSim = -1;
    for (const c of this.state.discovered) {
      const s = cosine(p.embedding, c.vec);
      if (s > bestSim) {
        bestSim = s;
        best = c;
      }
    }
    if (best && bestSim >= DISCOVER_JOIN) {
      const n = Math.min(best.n, COUNT_CAP);
      best.vec = normalize(best.vec.map((x, i) => (x * n + p.embedding[i]) / (n + 1)));
      best.n = Math.min(best.n + 1, COUNT_CAP);
    } else if (this.state.discovered.length < MAX_DISCOVERED) {
      this.state.discovered.push({
        id: `d${Date.now().toString(36)}${this.state.discovered.length}`,
        vec: p.embedding,
        n: 1,
      });
    }
    this.dirty = true;
  }

  /** Summary for a dashboard panel (no raw vectors or raw prompt text). */
  summary() {
    return {
      intents: INTENTS.map((i) => ({ intent: i, observations: this.state.intents[i].n })),
      discovered: this.state.discovered
        .map((d) => ({ id: d.id, size: d.n }))
        .sort((a, b) => b.size - a.size),
      learningStats: this.getLearningStats(),
    };
  }

  // -- persistence ----------------------------------------------------------
  private load(): { state: ModelState; migrated: boolean } | null {
    if (!this.statePath) return null;
    try {
      const raw = JSON.parse(fs.readFileSync(this.statePath, "utf8")) as Record<string, unknown>;
      if (!raw || raw.version !== 1) return null;
      const rawIntents = raw.intents as Record<string, { vec?: unknown; n?: unknown }> | undefined;
      if (
        !rawIntents ||
        !INTENTS.every(
          (i) =>
            Array.isArray(rawIntents[i]?.vec) &&
            (rawIntents[i].vec as unknown[]).length > 0 &&
            typeof rawIntents[i]?.n === "number"
        )
      ) {
        return null;
      }

      let migrated = false;
      const cleanIntents: Record<string, Centroid> = {};
      for (const i of INTENTS) {
        const entry = rawIntents[i] as Record<string, unknown>;
        if (Object.keys(entry).some((k) => k !== "vec" && k !== "n" && k !== "seedVec")) {
          migrated = true;
        }
        const vec = entry.vec as number[];
        const seedVec =
          Array.isArray(entry.seedVec) && entry.seedVec.length === vec.length
            ? (entry.seedVec as number[])
            : vec;
        cleanIntents[i] = {
          vec,
          seedVec,
          n: entry.n as number,
        };
      }

      const rawRecent = Array.isArray(raw.recentEmbeddings) ? raw.recentEmbeddings : [];
      const cleanRecent: number[][] = rawRecent
        .filter((e): e is number[] => Array.isArray(e) && e.length > 0)
        .slice(-MAX_RECENT_EMBEDDINGS);

      const rawDiscovered = Array.isArray(raw.discovered) ? raw.discovered : [];
      if (!Array.isArray(raw.discovered)) migrated = true;

      const cleanDiscovered: DiscoveredCluster[] = [];
      for (const item of rawDiscovered) {
        if (!item || typeof item !== "object") {
          migrated = true;
          continue;
        }
        const d = item as Record<string, unknown>;
        if (
          typeof d.id !== "string" ||
          !Array.isArray(d.vec) ||
          d.vec.length === 0 ||
          typeof d.n !== "number"
        ) {
          migrated = true;
          continue;
        }
        if ("example" in d || Object.keys(d).some((k) => k !== "id" && k !== "vec" && k !== "n")) {
          migrated = true;
        }
        cleanDiscovered.push({
          id: d.id,
          vec: d.vec as number[],
          n: d.n,
        });
      }

      return {
        state: {
          version: 1,
          intents: cleanIntents,
          discovered: cleanDiscovered,
          recentEmbeddings: cleanRecent,
        },
        migrated,
      };
    } catch {
      return null;
    }
  }

  /**
   * Flush any pending dirty state to disk immediately and wait for any
   * in-flight write to complete. Safe to call repeatedly.
   */
  async flush(): Promise<void> {
    if (this.pendingTimer) {
      clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
    if (!this.statePath) return;
    if (this.stateVersion === this.persistedVersion) {
      if (this.writeInFlight) {
        await this.writeInFlight;
      }
      return;
    }
    await this.enqueueWrite();
  }

  private save(force: boolean): void {
    if (!this.statePath || this.stateVersion === this.persistedVersion) return;
    const elapsed = this.lastSave === null ? Infinity : this.now() - this.lastSave;
    if (!force && elapsed < this.saveThrottleMs) {
      if (!this.pendingTimer) {
        const delayMs = Math.max(1, this.saveThrottleMs - elapsed);
        this.pendingTimer = setTimeout(() => {
          this.pendingTimer = null;
          if (this.stateVersion !== this.persistedVersion) {
            void this.enqueueWrite().catch((err) => {
              console.warn("[intentModel] could not persist state:", err);
            });
          }
        }, delayMs);
        if (typeof this.pendingTimer.unref === "function") {
          this.pendingTimer.unref();
        }
      }
      return;
    }
    if (this.pendingTimer) {
      clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
    void this.enqueueWrite().catch((err) => {
      console.warn("[intentModel] could not persist state:", err);
    });
  }

  private enqueueWrite(): Promise<void> {
    if (!this.statePath) return Promise.resolve();
    const filePath = this.statePath;
    const run = async () => {
      while (this.stateVersion !== this.persistedVersion) {
        const targetVersion = this.stateVersion;
        const snapshot = JSON.stringify(this.state);
        await this.writeAtomic(filePath, snapshot);
        this.persistedVersion = targetVersion;
        this.lastSave = this.now();
        this.dirty = this.stateVersion !== this.persistedVersion;
      }
    };
    const next = (this.writeInFlight ?? Promise.resolve()).then(run, run);
    const tracked = next.finally(() => {
      if (this.writeInFlight === tracked) {
        this.writeInFlight = null;
      }
    });
    this.writeInFlight = tracked;
    return tracked;
  }

  private async writeAtomic(filePath: string, data: string): Promise<void> {
    const dir = path.dirname(filePath);
    await fsp.mkdir(dir, { recursive: true });
    const tmpPath = path.join(
      dir,
      `.${path.basename(filePath)}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
    );
    let handle: fsp.FileHandle | null = null;
    try {
      handle = await fsp.open(tmpPath, "w");
      await handle.writeFile(data, "utf8");
      await handle.sync();
      await handle.close();
      handle = null;
      await fsp.rename(tmpPath, filePath);
    } catch (err) {
      if (handle) {
        await handle.close().catch(() => {});
      }
      await fsp.unlink(tmpPath).catch(() => {});
      throw err;
    }
  }
}

// ---------------------------------------------------------------------------
// Singleton accessor (null when the embedding library is unavailable)
// ---------------------------------------------------------------------------
let singleton: Promise<IntentModel | null> | null = null;

export function getIntentModel(): Promise<IntentModel | null> {
  if (!singleton) {
    singleton = (async () => {
      try {
        const embed = await getEmbedder();
        if (!embed) return null;
        const model = new IntentModel(embed, path.join(process.cwd(), "data", "intent-model.json"));
        await model.init();
        return model;
      } catch (err) {
        console.warn("[intentModel] init failed, falling back to regex classifier:", err);
        return null;
      }
    })();
  }
  return singleton;
}