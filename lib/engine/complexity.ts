/**
 * Kifayat Engine — Deterministic Pre-Routing Complexity Estimator
 *
 * Implements the validated Candidate D hybrid deterministic estimator (Task 12).
 * Estimates task difficulty independently of intent using:
 *   1. Domain & reasoning difficulty markers (architecture, proofs, concurrency, synthesis)
 *   2. Dependency & multi-constraint coupling
 *   3. Structural deliverables & clause counts (reusing decomposer subtask count)
 *   4. Bounded length signal with pasted-summary & simple-explanation dampeners
 *   5. Subtle contextual tie-breaker for multi-clause code/reasoning prompts
 *
 * Zero LLM calls, zero external dependencies, zero raw-prompt persistence.
 */

import { decomposeQuery } from "./decomposer";
import { estimateTokens } from "./optimizer";
import type { ComplexityLevel, ComplexityResult, IntentCategory } from "./types";

const HIGH_DIFFICULTY_RE =
  /\b(distributed|consensus|raft|paxos|byzantine|lock-free|concurrent|memory ordering|aba|multi-tenant|multi-region|end-to-end encrypted|key rotation|query planner|cost-based|register-allocated|ssa|prove by|mathematical induction|cauchy-schwarz|kkt|linearity of expectation|harmonic series|flp impossibility|speculative execution|side-channel|reconcile|conflicting|synthesis|synthesize|epistemic|trolley|biochemical|krebs|oxidative phosphorylation|lithography|prime editing|sovereign debt|multi-scene|unreliable perspectives|epistolary|palindromic|world-building|fault tolerance|consistency guarantees|clock-skew|split-brain)\b/gi;

const MEDIUM_DIFFICULTY_RE =
  /\b(trade-offs?|pros and cons|compare|analyze|evaluate|critique|step by step|causal|mitigate|validation|debounce|custom hook|paginated|window functions?|ctes?|binary search tree|cli argument|probability|without replacement|system of equations|compound interest|eigenvalues|eigenvectors|integration by parts|combinatorics|accelerates|asymmetric|symmetric|checks and balances|mitosis|meiosis|bgp|homeostasis|osi model|sonnet|persuasive|dialogue|executive summary|owasp|canary|blue-green|monorepo|oauth2|thrashing|evolution|difference between)\b/gi;

const SIMPLE_EXPLAIN_DAMPENER_RE =
  /^\s*(what does|what is|who |when |how many|in what year|define |name two|give one|summarize (this|the) (following )?(short )?(note|announcement)|condense this into \d+ words|give a (one-line|2-sentence|brief))/i;

const DEPENDENCY_RE =
  /\b(reconcile|balancing|linking|characterize when|ensuring every|while spilling|including|subject to|conditioned on|despite|under .* (partitions|constraints|limits)|without losing|interacting|interacted)\b/gi;

const PASTED_SUMMARY_RE =
  /^(summarize|condense|give a (?:2-sentence|one-line|brief) summary of) (?:this|the following) (?:short )?(?:note|announcement|text|paragraph):/i;

export interface ComplexityEstimateOptions {
  intent?: IntentCategory;
  /** Optional pre-computed subtask count from decomposeQuery() to avoid duplicate work. */
  subtaskCount?: number;
}

/**
 * Deterministically estimate prompt complexity ("low" | "medium" | "high").
 */
export function estimateComplexity(
  prompt: string,
  options?: ComplexityEstimateOptions
): ComplexityResult {
  const text = prompt?.trim() ?? "";
  if (!text) {
    return { level: "low", score: 0, signals: ["empty_prompt"] };
  }

  const tokens = estimateTokens(text);
  const subtasks = options?.subtaskCount ?? decomposeQuery(text).subtasks.length;
  const commasAndConj = (text.match(/\b(and|plus|with|including|as well as)\b|,/gi) ?? []).length;
  const constraints = (
    text.match(
      /\b(without|must|only|under \d+|at least|o\([^)]+\)|in \d+ (words|sentences|bullets)|with .* (validation|tests|handling|guarantees|bounds))\b/gi
    ) ?? []
  ).length;
  const artifacts = (
    text.match(
      /\b(table|tests|unit tests|flowchart|roadmap|timeline|diagram|analysis|report|comparison|monologue|verses|chorus|screenplay|bible)\b/gi
    ) ?? []
  ).length;

  const signals: string[] = [];
  const highHits = (text.match(HIGH_DIFFICULTY_RE) ?? []).length;
  const medHits = (text.match(MEDIUM_DIFFICULTY_RE) ?? []).length;
  const depHits = (text.match(DEPENDENCY_RE) ?? []).length;
  const isSimpleFrame = SIMPLE_EXPLAIN_DAMPENER_RE.test(text);
  const isShortPastedSummary = PASTED_SUMMARY_RE.test(text);

  let score = 0;

  // 1. Domain & reasoning difficulty (primary driver, max 0.65)
  const domainScore = Math.min(0.65, highHits * 0.32 + medHits * 0.18);
  score += domainScore;
  if (highHits > 0) signals.push(`high_domain=${highHits}`);
  if (medHits > 0) signals.push(`med_domain=${medHits}`);

  // 2. Dependency & multi-constraint coupling (max 0.25)
  const depScore = Math.min(0.25, depHits * 0.12 + (constraints >= 2 ? 0.10 : 0));
  score += depScore;
  if (depHits > 0) signals.push(`dep=${depHits}`);
  if (constraints >= 2) signals.push(`constraints=${constraints}`);

  // 3. Structural deliverables & multi-clause structure (max 0.25)
  const structScore = Math.min(
    0.25,
    (artifacts >= 2 ? 0.18 : artifacts === 1 ? 0.09 : 0) +
      (commasAndConj >= 3 ? 0.12 : commasAndConj >= 2 ? 0.06 : 0)
  );
  score += structScore;
  if (artifacts > 0) signals.push(`artifacts=${artifacts}`);
  if (commasAndConj >= 2) signals.push(`clauses=${commasAndConj}`);
  if (subtasks >= 2) signals.push(`subtasks=${subtasks}`);

  // 4. Bounded length contribution (suppressed for pasted-text summaries)
  if (!isShortPastedSummary) {
    if (tokens >= 32) {
      score += 0.12;
      signals.push("tokens>=32");
    } else if (tokens >= 18) {
      score += 0.06;
      signals.push("tokens>=18");
    }
  } else {
    score *= 0.45;
    signals.push("pasted_summary_dampener");
  }

  // 5. Simple explanatory framing dampener
  if (isSimpleFrame && highHits <= 1 && artifacts === 0 && depHits === 0) {
    score = Math.min(score, 0.22);
    signals.push("simple_explain_cap");
  }

  // 6. Contextual intent tie-breaker (never overrides complexity alone)
  if (
    options?.intent &&
    (options.intent === "code" || options.intent === "reasoning") &&
    commasAndConj >= 2 &&
    tokens >= 20
  ) {
    score += 0.06;
    signals.push("intent_context");
  }

  const bounded = Math.min(1, Math.max(0, score));
  const level: ComplexityLevel =
    bounded >= 0.48 ? "high" : bounded >= 0.20 ? "medium" : "low";

  return { level, score: bounded, signals };
}
