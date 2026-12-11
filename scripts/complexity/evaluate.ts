/**
 * Kifayat — Task 12: Deterministic Complexity Estimator Evaluation & Routing Simulation
 *
 * Evaluates 4 deterministic candidate complexity estimators (A, B, C, D) across the
 * 120-prompt dataset (60 DEV / 60 VAL) and simulates complexity-aware routing vs baseline.
 *
 * Zero LLM calls, zero external dependencies, zero production code modified.
 * Usage: npx tsx scripts/complexity/evaluate.ts
 */

import { COMPLEXITY_DATASET, type ComplexityLevel, type ComplexityPrompt } from "./dataset";
import { decomposeQuery } from "../../lib/engine/decomposer";
import { estimateTokens } from "../../lib/engine/optimizer";
import type { IntentCategory } from "../../lib/engine/types";

const LEVELS: ComplexityLevel[] = ["low", "medium", "high"];

interface EstimateOutput {
  level: ComplexityLevel;
  score: number;
  signals: string[];
}

// ---------------------------------------------------------------------------
// Candidate A: Length Only
// ---------------------------------------------------------------------------
function estimateCandidateA(prompt: string): EstimateOutput {
  const tokens = estimateTokens(prompt);
  if (tokens <= 18) return { level: "low", score: 0.2, signals: [`tokens=${tokens}`] };
  if (tokens <= 38) return { level: "medium", score: 0.5, signals: [`tokens=${tokens}`] };
  return { level: "high", score: 0.85, signals: [`tokens=${tokens}`] };
}

// ---------------------------------------------------------------------------
// Candidate B: Structural Signals (length + subtasks + deliverables + constraints)
// ---------------------------------------------------------------------------
function countStructuralSignals(prompt: string) {
  const tokens = estimateTokens(prompt);
  const decomp = decomposeQuery(prompt);
  const subtasks = decomp.subtasks.length;
  const commasAndConj = (prompt.match(/\b(and|plus|with|including|as well as)\b|,/gi) ?? []).length;
  const constraints = (
    prompt.match(
      /\b(without|must|only|under \d+|at least|o\([^)]+\)|in \d+ (words|sentences|bullets)|with .* (validation|tests|handling|guarantees|bounds))\b/gi
    ) ?? []
  ).length;
  const artifacts = (
    prompt.match(
      /\b(table|tests|unit tests|flowchart|roadmap|timeline|diagram|analysis|report|comparison|monologue|verses|chorus|screenplay|bible)\b/gi
    ) ?? []
  ).length;

  return { tokens, subtasks, commasAndConj, constraints, artifacts, decomp };
}

function estimateCandidateB(prompt: string): EstimateOutput {
  const s = countStructuralSignals(prompt);
  const signals: string[] = [];
  let score = 0;

  if (s.tokens > 45) { score += 0.30; signals.push("long_prompt"); }
  else if (s.tokens > 18) { score += 0.15; signals.push("medium_length"); }

  if (s.subtasks >= 2) { score += 0.20; signals.push(`subtasks=${s.subtasks}`); }
  if (s.commasAndConj >= 3) { score += 0.20; signals.push(`clauses=${s.commasAndConj}`); }
  else if (s.commasAndConj >= 1) { score += 0.10; }

  if (s.constraints >= 2) { score += 0.20; signals.push(`constraints=${s.constraints}`); }
  else if (s.constraints === 1) { score += 0.10; }

  if (s.artifacts >= 2) { score += 0.20; signals.push(`artifacts=${s.artifacts}`); }
  else if (s.artifacts === 1) { score += 0.10; }

  const level: ComplexityLevel = score >= 0.55 ? "high" : score >= 0.25 ? "medium" : "low";
  return { level, score: Math.min(1, score), signals };
}

// ---------------------------------------------------------------------------
// Candidate C: Lexical Domain Difficulty & Dependency Signals
// ---------------------------------------------------------------------------
const HIGH_DIFFICULTY_RE =
  /\b(distributed|consensus|raft|paxos|byzantine|lock-free|concurrent|memory ordering|aba|multi-tenant|multi-region|end-to-end encrypted|key rotation|query planner|cost-based|register-allocated|ssa|prove by|mathematical induction|cauchy-schwarz|kkt|linearity of expectation|harmonic series|flp impossibility|speculative execution|side-channel|reconcile|conflicting|synthesis|synthesize|epistemic|trolley|biochemical|krebs|oxidative phosphorylation|lithography|prime editing|sovereign debt|multi-scene|unreliable perspectives|epistolary|palindromic|world-building|fault tolerance|consistency guarantees|clock-skew|split-brain)\b/gi;

const MEDIUM_DIFFICULTY_RE =
  /\b(trade-offs?|pros and cons|compare|analyze|evaluate|critique|step by step|causal|mitigate|validation|debounce|custom hook|paginated|window functions?|ctes?|binary search tree|cli argument|probability|without replacement|system of equations|compound interest|eigenvalues|eigenvectors|integration by parts|combinatorics|accelerates|asymmetric|symmetric|checks and balances|mitosis|meiosis|bgp|homeostasis|osi model|sonnet|persuasive|dialogue|executive summary|owasp|canary|blue-green|monorepo|oauth2|thrashing|evolution|difference between)\b/gi;

const SIMPLE_EXPLAIN_DAMPENER_RE =
  /^\s*(what does|what is|who |when |how many|in what year|define |name two|give one|summarize (this|the) (following )?(short )?(note|announcement)|condense this into \d+ words|give a (one-line|2-sentence|brief))/i;

const DEPENDENCY_RE =
  /\b(reconcile|balancing|linking|characterize when|ensuring every|while spilling|including|subject to|conditioned on|despite|under .* (partitions|constraints|limits)|without losing|interacting|interacted)\b/gi;

function estimateCandidateC(prompt: string): EstimateOutput {
  const signals: string[] = [];
  const highHits = (prompt.match(HIGH_DIFFICULTY_RE) ?? []).length;
  const medHits = (prompt.match(MEDIUM_DIFFICULTY_RE) ?? []).length;
  const depHits = (prompt.match(DEPENDENCY_RE) ?? []).length;
  const isSimpleFrame = SIMPLE_EXPLAIN_DAMPENER_RE.test(prompt);

  let score = highHits * 0.35 + medHits * 0.22 + depHits * 0.15;
  if (isSimpleFrame && highHits === 0) {
    score *= 0.4;
    signals.push("simple_frame_dampener");
  }
  if (highHits > 0) signals.push(`high_domain=${highHits}`);
  if (medHits > 0) signals.push(`med_domain=${medHits}`);
  if (depHits > 0) signals.push(`dep=${depHits}`);

  const level: ComplexityLevel = score >= 0.50 ? "high" : score >= 0.20 ? "medium" : "low";
  return { level, score: Math.min(1, score), signals };
}

// ---------------------------------------------------------------------------
// Candidate D: Hybrid Deterministic Estimator (Structural + Lexical/Dependency + Dampeners)
// ---------------------------------------------------------------------------
function estimateCandidateD(prompt: string, intent?: IntentCategory): EstimateOutput {
  const s = countStructuralSignals(prompt);
  const signals: string[] = [];

  const highHits = (prompt.match(HIGH_DIFFICULTY_RE) ?? []).length;
  const medHits = (prompt.match(MEDIUM_DIFFICULTY_RE) ?? []).length;
  const depHits = (prompt.match(DEPENDENCY_RE) ?? []).length;
  const isSimpleFrame = SIMPLE_EXPLAIN_DAMPENER_RE.test(prompt);

  // Detect "summarize/condense pasted short text" (long-but-easy)
  const isShortPastedSummary =
    /^(summarize|condense|give a (?:2-sentence|one-line|brief) summary of) (?:this|the following) (?:short )?(?:note|announcement|text|paragraph):/i.test(
      prompt.trim()
    );

  let score = 0;

  // 1. Domain & reasoning difficulty (primary driver, max 0.65)
  const domainScore = Math.min(0.65, highHits * 0.32 + medHits * 0.18);
  score += domainScore;
  if (highHits > 0) signals.push(`high_domain=${highHits}`);
  if (medHits > 0) signals.push(`med_domain=${medHits}`);

  // 2. Dependency & multi-constraint coupling (max 0.25)
  const depScore = Math.min(0.25, depHits * 0.12 + (s.constraints >= 2 ? 0.10 : 0));
  score += depScore;
  if (depHits > 0) signals.push(`dep=${depHits}`);

  // 3. Structural deliverables & subtasks (max 0.25)
  const structScore = Math.min(
    0.25,
    (s.artifacts >= 2 ? 0.18 : s.artifacts === 1 ? 0.09 : 0) +
      (s.commasAndConj >= 3 ? 0.12 : s.commasAndConj >= 2 ? 0.06 : 0)
  );
  score += structScore;
  if (s.artifacts > 0) signals.push(`artifacts=${s.artifacts}`);
  if (s.commasAndConj >= 2) signals.push(`clauses=${s.commasAndConj}`);

  // 4. Bounded length signal (only modest weight; suppressed for pasted-text summaries)
  if (!isShortPastedSummary) {
    if (s.tokens >= 32) { score += 0.12; signals.push(`tokens>=32`); }
    else if (s.tokens >= 18) { score += 0.06; signals.push(`tokens>=18`); }
  } else {
    score *= 0.45;
    signals.push("pasted_summary_dampener");
  }

  // 5. Simple explanatory framing dampener (prevents "what does distributed systems mean" from hitting high)
  if (isSimpleFrame && highHits <= 1 && s.artifacts === 0 && depHits === 0) {
    score = Math.min(score, 0.22);
    signals.push("simple_explain_cap");
  }

  // 6. Contextual intent signal: never overrides, only breaks tight ties for multi-clause code/reasoning
  if (intent && (intent === "code" || intent === "reasoning") && s.commasAndConj >= 2 && s.tokens >= 20) {
    score += 0.06;
    signals.push("intent_context");
  }

  const bounded = Math.min(1, Math.max(0, score));
  const level: ComplexityLevel = bounded >= 0.48 ? "high" : bounded >= 0.20 ? "medium" : "low";
  return { level, score: bounded, signals };
}

// ---------------------------------------------------------------------------
// Metrics & Reporting
// ---------------------------------------------------------------------------
function scorePredictions(
  items: ComplexityPrompt[],
  fn: (p: ComplexityPrompt) => EstimateOutput
) {
  const t0 = performance.now();
  const preds = items.map((item) => ({ item, out: fn(item) }));
  const ms = performance.now() - t0;

  const acc = preds.filter((p) => p.item.expected === p.out.level).length / preds.length;
  const conf: Record<ComplexityLevel, Record<ComplexityLevel, number>> = {
    low: { low: 0, medium: 0, high: 0 },
    medium: { low: 0, medium: 0, high: 0 },
    high: { low: 0, medium: 0, high: 0 },
  };
  for (const p of preds) conf[p.item.expected][p.out.level]++;

  let f1Sum = 0;
  const perClass: Record<string, { p: string; r: string; f1: string }> = {};
  for (const lvl of LEVELS) {
    const tp = conf[lvl][lvl];
    const fp = LEVELS.filter((x) => x !== lvl).reduce((s, x) => s + conf[x][lvl], 0);
    const fnCount = LEVELS.filter((x) => x !== lvl).reduce((s, x) => s + conf[lvl][x], 0);
    const pr = tp + fp > 0 ? tp / (tp + fp) : 0;
    const rc = tp + fnCount > 0 ? tp / (tp + fnCount) : 0;
    const f1 = pr + rc > 0 ? (2 * pr * rc) / (pr + rc) : 0;
    f1Sum += f1;
    perClass[lvl] = {
      p: (pr * 100).toFixed(1) + "%",
      r: (rc * 100).toFixed(1) + "%",
      f1: (f1 * 100).toFixed(1) + "%",
    };
  }

  const highTotal = items.filter((i) => i.expected === "high").length;
  const lowTotal = items.filter((i) => i.expected === "low").length;
  const highToLow = conf.high.low;
  const lowToHigh = conf.low.high;

  const perIntent: Record<string, string> = {};
  for (const intent of ["code", "reasoning", "math", "summarization", "factual", "creative"]) {
    const sub = preds.filter((p) => p.item.intent === intent);
    perIntent[intent] = `${sub.filter((p) => p.item.expected === p.out.level).length}/${sub.length} (${((sub.filter((p) => p.item.expected === p.out.level).length / sub.length) * 100).toFixed(1)}%)`;
  }

  return {
    n: items.length,
    acc: (acc * 100).toFixed(1) + "%",
    macroF1: ((f1Sum / 3) * 100).toFixed(1) + "%",
    perClass,
    confusion: conf,
    highToLow: `${highToLow}/${highTotal} (${((highToLow / highTotal) * 100).toFixed(1)}%)`,
    lowToHigh: `${lowToHigh}/${lowTotal} (${((lowToHigh / lowTotal) * 100).toFixed(1)}%)`,
    perIntent,
    ms: ms.toFixed(2),
    misses: preds
      .filter((p) => p.item.expected !== p.out.level)
      .map((p) => `${p.item.id}(${p.item.expected}->${p.out.level}, score=${p.out.score.toFixed(2)}): ${p.item.prompt.slice(0, 55)}`),
  };
}

function simulateRouting(valItems: ComplexityPrompt[]) {
  // Simulate Baseline (HARD_INTENTS skip T1) vs Complexity-Aware (low->T1, medium->T1/T2, high->T2)
  // Using approximate average tokens per tier to compare relative cost & Tier 1 skip rate.
  const HARD = new Set<IntentCategory>(["code", "reasoning"]);
  let baseT1 = 0, baseT2 = 0, baseHighOnT1 = 0, baseLowSkippedT1 = 0;
  let compT1 = 0, compT2 = 0, compHighOnT1 = 0, compLowSkippedT1 = 0;

  for (const item of valItems) {
    // Baseline
    const baseSkip = HARD.has(item.intent);
    if (baseSkip) {
      baseT2++;
      if (item.expected === "low") baseLowSkippedT1++;
    } else {
      baseT1++;
      if (item.expected === "high") baseHighOnT1++;
    }

    // Candidate D Complexity-Aware
    const est = estimateCandidateD(item.prompt, item.intent);
    if (est.level === "high") {
      compT2++;
    } else if (est.level === "medium" && HARD.has(item.intent)) {
      compT2++;
    } else {
      compT1++;
      if (item.expected === "high") compHighOnT1++;
    }
    if (est.level !== "low" && item.expected === "low") compLowSkippedT1++;
  }

  return {
    n: valItems.length,
    baseline: {
      tier1Routes: baseT1,
      tier2Or3Routes: baseT2,
      highComplexityMisroutedToTier1: baseHighOnT1,
      lowComplexityForcedPastTier1: baseLowSkippedT1,
    },
    complexityAware: {
      tier1Routes: compT1,
      tier2Or3Routes: compT2,
      highComplexityMisroutedToTier1: compHighOnT1,
      lowComplexityForcedPastTier1: compLowSkippedT1,
    },
  };
}

function main() {
  const dev = COMPLEXITY_DATASET.filter((d) => d.split === "dev");
  const val = COMPLEXITY_DATASET.filter((d) => d.split === "val");
  console.log(`Dataset: total=${COMPLEXITY_DATASET.length}, dev=${dev.length}, val=${val.length}`);

  const candidates: { name: string; fn: (p: ComplexityPrompt) => EstimateOutput }[] = [
    { name: "Candidate A (Length Only)", fn: (p) => estimateCandidateA(p.prompt) },
    { name: "Candidate B (Structural)", fn: (p) => estimateCandidateB(p.prompt) },
    { name: "Candidate C (Lexical + Dep)", fn: (p) => estimateCandidateC(p.prompt) },
    { name: "Candidate D (Hybrid)", fn: (p) => estimateCandidateD(p.prompt, p.intent) },
  ];

  console.log("\n=== HELD-OUT VALIDATION SPLIT (n=60) ===");
  for (const c of candidates) {
    const res = scorePredictions(val, c.fn);
    console.log(`\n--- ${c.name} ---`);
    console.log({
      acc: res.acc,
      macroF1: res.macroF1,
      perClass: res.perClass,
      confusion: res.confusion,
      highToLow: res.highToLow,
      lowToHigh: res.lowToHigh,
      perIntent: res.perIntent,
      ms: res.ms,
    });
  }

  console.log("\n=== CANDIDATE D FULL DATASET (n=120) & DEV (n=60) ===");
  const devD = scorePredictions(dev, (p) => estimateCandidateD(p.prompt, p.intent));
  const fullD = scorePredictions(COMPLEXITY_DATASET, (p) => estimateCandidateD(p.prompt, p.intent));
  console.log("DEV (n=60):", { acc: devD.acc, macroF1: devD.macroF1, highToLow: devD.highToLow, lowToHigh: devD.lowToHigh });
  console.log("FULL (n=120):", { acc: fullD.acc, macroF1: fullD.macroF1, highToLow: fullD.highToLow, lowToHigh: fullD.lowToHigh });
  console.log("Candidate D VAL misses:", scorePredictions(val, (p) => estimateCandidateD(p.prompt, p.intent)).misses);

  console.log("\n=== ROUTING SIMULATION ON VAL (n=60) ===");
  console.log(JSON.stringify(simulateRouting(val), null, 2));
}

main();
