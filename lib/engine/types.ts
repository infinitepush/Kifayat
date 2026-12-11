/**
 * Kifayat Engine — Shared Types
 *
 * Central type definitions used across all engine components.
 * Keep this file minimal — only types that cross component boundaries belong here.
 */

// ---------------------------------------------------------------------------
// Intent categories
// ---------------------------------------------------------------------------

/**
 * The set of intent categories the classifier recognises.
 * "general" is the catch-all for anything the classifier isn't sure about.
 *
 * This is NOT a fixed closed-world list — the classifier can produce any string,
 * but these are the well-known categories with specialised system prompts and
 * max_tokens caps. Unknown categories fall back to "general" behaviour.
 */
export type IntentCategory =
  | "math"
  | "code"
  | "summarization"
  | "sentiment"
  | "factual"
  | "creative"
  | "reasoning"
  | "extraction"
  | "translation"
  | "general";

// ---------------------------------------------------------------------------
// Classifier
// ---------------------------------------------------------------------------

export interface ClassificationResult {
  category: IntentCategory;
  /** 0–1. How confident the classifier is. <0.6 = used cheap-model fallback. */
  confidence: number;
  /** Whether we fell back to a cheap-model call to classify. */
  usedModelFallback: boolean;
  /** Which stage produced the classification. */
  source?: "regex" | "embedding" | "model";
}

// ---------------------------------------------------------------------------
// Decomposer
// ---------------------------------------------------------------------------

export interface DecomposedQuery {
  subtasks: string[];
  wasDecomposed: boolean;
}

// ---------------------------------------------------------------------------
// Prompt Optimizer
// ---------------------------------------------------------------------------

export interface OptimizedPrompt {
  /** The trimmed/compressed user prompt sent as the human turn. */
  userPrompt: string;
  /** The specialised system prompt injected for this intent. */
  systemPrompt: string;
  /** Hard output token cap for this intent category. */
  maxTokens: number;
  /** Estimated number of tokens saved on the input side vs the original. */
  inputTokensSaved: number;
}

// ---------------------------------------------------------------------------
// Cascade / tier execution
// ---------------------------------------------------------------------------

/**
 * Result from running a single tier attempt.
 * The cascade uses this to decide whether to escalate.
 */
export type Tier0Source = "cache" | "arithmetic";

export type ComplexityLevel = "low" | "medium" | "high";

export interface ComplexityResult {
  level: ComplexityLevel;
  score: number;
  signals: string[];
}

export interface TierResult {
  answer: string;
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
  /** 0–1 routing confidence heuristic. Used internally — NOT shown as accuracy. */
  routingConfidence: number;
  tier: 0 | 1 | 2 | 3;
  /** Distinguishes Tier 0 exact-cache hits from local arithmetic evaluation. */
  tier0Source?: Tier0Source;
  /** Actual model identifier selected for this execution (confirmed or requested). */
  selectedModel?: string;
  /** Exact model ID requested from the provider. */
  requestedModel?: string;
  /** Model ID returned by the provider response, when available. */
  confirmedModel?: string;
  /** Provider identifier (e.g. "groq", "openai", "openrouter", "custom"). */
  provider?: string;
  /** Sanitized provider base URL (never contains credentials). */
  effectiveBaseUrl?: string;
  /** Whether a user-supplied BYOK configuration executed this tier. */
  byokUsed?: boolean;
  /** Non-sensitive error summary if execution failed. */
  errorMessage?: string;
  /** Concise explanation of why the cascade selected this tier. */
  routingReason?: string;
  /** True if this tier hit an error and produced a degraded/fallback answer. */
  degraded: boolean;
}

// ---------------------------------------------------------------------------
// Full pipeline result (per subtask, then reassembled)
// ---------------------------------------------------------------------------

export interface SubtaskResult {
  subtask: string;
  classification: ClassificationResult;
  complexity?: ComplexityResult;
  optimizedPrompt: OptimizedPrompt;
  tierResult: TierResult;
}

// ---------------------------------------------------------------------------
// Final optimised pipeline output
// ---------------------------------------------------------------------------

export interface OptimizedOutput {
  /** The final stitched answer shown to the user. */
  answer: string;
  subtaskResults: SubtaskResult[];

  totalTokensIn: number;
  totalTokensOut: number;
  latencyMs: number;

  /** Highest tier reached across all subtasks. */
  tierUsed: 0 | 1 | 2 | 3;
  /** Execution source when tierUsed === 0 ("cache" vs "arithmetic"). */
  tier0Source?: Tier0Source;
  /** Pre-routing complexity estimate (primary/max across subtasks). */
  complexity?: ComplexityResult;
  /** Actual model identifier selected. */
  selectedModel?: string;
  /** Exact model ID requested from the provider. */
  requestedModel?: string;
  /** Model ID returned by the provider response, when available. */
  confirmedModel?: string;
  /** Provider identifier (e.g. "groq", "openai", "openrouter", "custom"). */
  provider?: string;
  /** Sanitized provider base URL (never contains credentials). */
  effectiveBaseUrl?: string;
  /** Whether a user-supplied BYOK configuration executed this request. */
  byokUsed?: boolean;
  /** Non-sensitive error summary if execution failed. */
  errorMessage?: string;
  /** Concise routing decision reason. */
  routingReason?: string;
  /** Primary intent category (from the first or longest subtask). */
  intentCategory: IntentCategory;
  wasDecomposed: boolean;
  subtaskCount: number;
  degraded: boolean;

  /** Aggregate routing confidence (min across subtasks — most conservative). */
  routingConfidence: number;
}

// ---------------------------------------------------------------------------
// Compare endpoint — naive vs optimised
// ---------------------------------------------------------------------------

export interface NaiveResult {
  answer: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  latencyMs: number;
}

export interface CompareOutput {
  naive: NaiveResult;
  optimized: OptimizedOutput & { costUsd: number; cacheHit: boolean };
  qualityPreservation: number; // cosine similarity of embeddings
  tokenSavingsPct: number | null;
  costSavingsPct: number | null;
  savingsValid: boolean;
  savingsInvalidReason?: string;
}

// ---------------------------------------------------------------------------
// BYOK context (request-scoped, never persisted)
// ---------------------------------------------------------------------------

export type ByokProvider = "openai" | "groq" | "openrouter" | "custom";

export interface ByokContext {
  apiKey: string;
  /** OpenAI-compatible base URL. Defaults to OpenAI's endpoint if not supplied. */
  baseUrl?: string;
  /** Explicit model ID selected by the user for Tier 2 BYOK. */
  model?: string;
  /** Provider identifier (openai, groq, openrouter, custom). */
  provider?: ByokProvider;
}

export interface ConversationContextMessage {
  role: "user" | "assistant";
  content: string;
}