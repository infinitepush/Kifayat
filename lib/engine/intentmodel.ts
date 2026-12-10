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
import path from "node:path";
import type { IntentCategory } from "./types";
import { getEmbedder, cosine } from "./embedder";

export type EmbedFn = (texts: string[]) => Promise<number[][]>;

// ---------------------------------------------------------------------------
// Tunables
// ---------------------------------------------------------------------------
export const MIN_SIMILARITY = 0.35; // below this the model abstains
export const MIN_MARGIN = 0.03; // best minus second best; below this it abstains
const LEARN_MIN_SIMILARITY = 0.5; // only drift a centroid when this confident
const DISCOVER_BELOW = 0.3; // fits no intent -> candidate for a discovered cluster
const DISCOVER_JOIN = 0.6; // similarity needed to join an existing discovered cluster
const MAX_DISCOVERED = 50;
const COUNT_CAP = 200; // bounds the running-mean window so centroids keep adapting
const SAVE_EVERY_MS = 5000;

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
}
export interface DiscoveredCluster {
  id: string;
  vec: number[];
  n: number;
  example: string;
}
interface ModelState {
  version: 1;
  intents: Record<string, Centroid>;
  discovered: DiscoveredCluster[];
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

export class IntentModel {
  private state: ModelState = { version: 1, intents: {}, discovered: [] };
  private lastSave = 0;
  private dirty = false;

  constructor(
    private embed: EmbedFn,
    private statePath: string | null
  ) {}

  /** Load saved state, or build centroids from the seed prompts. */
  async init(): Promise<void> {
    const loaded = this.load();
    if (loaded) {
      this.state = loaded;
      return;
    }
    for (const intent of INTENTS) {
      const vecs = await this.embed(SEEDS[intent]);
      this.state.intents[intent] = { vec: meanVec(vecs), n: SEEDS[intent].length };
    }
    this.dirty = true;
    this.save(true);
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
   * Online training step. Call with `trusted = true` only when an independent
   * signal agrees with the prediction (the pipeline uses regex agreement).
   */
  learn(p: IntentPrediction, trusted: boolean): void {
    if (trusted && p.similarity >= LEARN_MIN_SIMILARITY) {
      const c = this.state.intents[p.category];
      const n = Math.min(c.n, COUNT_CAP);
      c.vec = normalize(c.vec.map((x, i) => (x * n + p.embedding[i]) / (n + 1)));
      c.n = Math.min(c.n + 1, COUNT_CAP);
      this.dirty = true;
    } else if (p.similarity < DISCOVER_BELOW) {
      this.discover(p);
    }
    this.save(false);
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
        example: p.text.slice(0, 120),
      });
    }
    this.dirty = true;
  }

  /** Summary for a dashboard panel (no raw vectors). */
  summary() {
    return {
      intents: INTENTS.map((i) => ({ intent: i, observations: this.state.intents[i].n })),
      discovered: this.state.discovered
        .map((d) => ({ id: d.id, size: d.n, example: d.example }))
        .sort((a, b) => b.size - a.size),
    };
  }

  // -- persistence ----------------------------------------------------------
  private load(): ModelState | null {
    if (!this.statePath) return null;
    try {
      const s = JSON.parse(fs.readFileSync(this.statePath, "utf8")) as ModelState;
      if (s.version !== 1) return null;
      if (!INTENTS.every((i) => s.intents?.[i]?.vec?.length)) return null;
      return s;
    } catch {
      return null;
    }
  }

  private save(force: boolean): void {
    if (!this.statePath || !this.dirty) return;
    const now = Date.now();
    if (!force && now - this.lastSave < SAVE_EVERY_MS) return;
    try {
      fs.mkdirSync(path.dirname(this.statePath), { recursive: true });
      fs.writeFileSync(this.statePath, JSON.stringify(this.state));
      this.lastSave = now;
      this.dirty = false;
    } catch (err) {
      console.warn("[intentModel] could not persist state:", err);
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