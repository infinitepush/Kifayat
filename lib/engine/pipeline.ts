/**
 * Kifayat Engine — Main Pipeline Orchestrator
 *
 * Wires together: Decomposer → Classifier → Optimizer → Cascade → Reassembler
 *
 * Also provides the naive (unoptimised) run for the /api/compare endpoint.
 */

import OpenAI from "openai";
import { decomposeQuery } from "./decomposer";
import { classifyIntent } from "./classifier";
import { optimizePrompt, estimateTokens, postProcessAnswer } from "./optimizer";
import { estimateComplexity } from "./complexity";
import { runCascade } from "./cascade";
import { reassemble } from "./reassembler";
import { withRetry } from "./retry";
import type {
  OptimizedOutput,
  SubtaskResult,
  ByokContext,
  NaiveResult,
  IntentCategory,
  ConversationContextMessage,
} from "./types";

// ---------------------------------------------------------------------------
// Provider clients
// ---------------------------------------------------------------------------

function getGroqClient(): OpenAI {
  const key = process.env.GROQ_API_KEY;
  if (!key) {
    throw new Error(
      "GROQ_API_KEY environment variable is required. Set it in .env.local"
    );
  }
  return new OpenAI({
    apiKey: key,
    baseURL: "https://api.groq.com/openai/v1",
  });
}

function getTier2Client(): OpenAI | undefined {
  const key = process.env.OPENAI_API_KEY;
  if (!key) return undefined;
  return new OpenAI({ apiKey: key });
}

// ---------------------------------------------------------------------------
// Cost estimation (rough, using public pricing as of 2024)
// ---------------------------------------------------------------------------

interface ModelPricing {
  inputPerMToken: number; // USD per million input tokens
  outputPerMToken: number; // USD per million output tokens
}

const MODEL_PRICING: Record<string, ModelPricing> = {
  "openai/gpt-oss-20b": { inputPerMToken: 0.075, outputPerMToken: 0.30 },
  "openai/gpt-oss-120b": { inputPerMToken: 0.15, outputPerMToken: 0.60 },
  "llama-3.1-8b-instant": { inputPerMToken: 0.05, outputPerMToken: 0.08 },
  "llama-3.1-70b-versatile": { inputPerMToken: 0.59, outputPerMToken: 0.79 },
  "gpt-4o-mini": { inputPerMToken: 0.15, outputPerMToken: 0.60 },
  "gpt-4o": { inputPerMToken: 5.0, outputPerMToken: 15.0 },
  "default": { inputPerMToken: 0.5, outputPerMToken: 1.5 },
};

export function estimateCostUsd(
  model: string,
  tokensIn: number,
  tokensOut: number
): number {
  const pricing = MODEL_PRICING[model] ?? MODEL_PRICING["default"];
  return (
    (tokensIn / 1_000_000) * pricing.inputPerMToken +
    (tokensOut / 1_000_000) * pricing.outputPerMToken
  );
}

// Tier → model name mapping (for cost calculation)
const TIER_MODELS: Record<number, string> = {
  0: "openai/gpt-oss-20b", // free tier, 0 actual cost
  1: "openai/gpt-oss-20b",
  2: "gpt-4o-mini",
  3: "openai/gpt-oss-20b",
};

// ---------------------------------------------------------------------------
// Optimised pipeline
// ---------------------------------------------------------------------------

const MAX_CONTEXT_MESSAGES = 8;
const MAX_CONTEXT_MESSAGE_CHARS = 1200;
const MAX_TOTAL_CONTEXT_CHARS = 6000;

/**
 * Bound conversation history to a recent chronological window so context
 * stays within token budgets without altering the latest prompt's classification.
 */
export function boundConversationContext(
  context?: ConversationContextMessage[]
): ConversationContextMessage[] {
  if (!context || context.length === 0) return [];
  const recent = context
    .filter(
      (m) =>
        (m.role === "user" || m.role === "assistant") &&
        typeof m.content === "string" &&
        m.content.trim().length > 0
    )
    .slice(-MAX_CONTEXT_MESSAGES)
    .map((m) => ({
      role: m.role,
      content:
        m.content.length > MAX_CONTEXT_MESSAGE_CHARS
          ? `${m.content.slice(0, MAX_CONTEXT_MESSAGE_CHARS)}...`
          : m.content,
    }));

  // Enforce total character budget from newest backwards
  const selected: ConversationContextMessage[] = [];
  let totalChars = 0;
  for (let i = recent.length - 1; i >= 0; i--) {
    const msg = recent[i];
    if (totalChars + msg.content.length > MAX_TOTAL_CONTEXT_CHARS && selected.length > 0) {
      break;
    }
    selected.unshift(msg);
    totalChars += msg.content.length;
  }
  return selected;
}

export async function runOptimizedPipeline(
  prompt: string,
  byok?: ByokContext,
  conversationContext?: ConversationContextMessage[],
  options?: { forceTier2?: boolean; tier2ClientOverride?: OpenAI }
): Promise<OptimizedOutput> {
  const groqClient = getGroqClient();
  const tier2Client = getTier2Client();
  const pipelineStart = Date.now();
  const boundedContext = boundConversationContext(conversationContext);

  if (!prompt?.trim()) {
    return createEmptyOutput(prompt);
  }

  // Step 1: Decompose
  const { subtasks, wasDecomposed } = decomposeQuery(prompt);

  // Step 2–4: Classify → Optimize → Cascade for each subtask
  const subtaskResults: SubtaskResult[] = [];

  for (const subtask of subtasks) {
    // Classify
    const classification = await classifyIntent(subtask, groqClient);

    // Estimate pre-routing complexity (deterministic, 0 LLM calls)
    const complexity = estimateComplexity(subtask, {
      intent: classification.category,
      subtaskCount: subtasks.length,
    });

    // Optimize
    const optimizedPrompt = optimizePrompt(subtask, classification.category);

    // Cascade
    const tierResult = await runCascade({
      optimizedPrompt,
      category: classification.category,
      complexity,
      conversationContext: boundedContext,
      byok,
      forceTier2: options?.forceTier2,
      groqClient,
      tier2Client,
      tier2ClientOverride: options?.tier2ClientOverride,
    });

    subtaskResults.push({ subtask, classification, complexity, optimizedPrompt, tierResult });
  }

  // Step 5: Reassemble
  const finalAnswer = reassemble(subtaskResults);

  // Aggregate metrics
  const totalTokensIn = subtaskResults.reduce(
    (sum, r) => sum + r.tierResult.tokensIn + r.optimizedPrompt.inputTokensSaved,
    0
  );
  const totalOptimizedTokensIn = subtaskResults.reduce(
    (sum, r) => sum + r.tierResult.tokensIn,
    0
  );
  const totalTokensOut = subtaskResults.reduce(
    (sum, r) => sum + r.tierResult.tokensOut,
    0
  );
  const maxTier = Math.max(...subtaskResults.map((r) => r.tierResult.tier)) as
    | 0
    | 1
    | 2
    | 3;
  const tier0Source =
    maxTier === 0
      ? subtaskResults.find((r) => r.tierResult.tier === 0)?.tierResult.tier0Source
      : undefined;
  const highestTierSubtask =
    subtaskResults.find((r) => r.tierResult.tier === maxTier) ?? subtaskResults[0];
  const primaryComplexity =
    subtaskResults
      .map((r) => r.complexity)
      .filter((c): c is NonNullable<typeof c> => Boolean(c))
      .sort((a, b) => b.score - a.score)[0] ?? undefined;
  const primaryCategory =
    subtaskResults[0]?.classification.category ?? "general";
  const anyDegraded = subtaskResults.some((r) => r.tierResult.degraded);
  const minConfidence = Math.min(
    ...subtaskResults.map((r) => r.tierResult.routingConfidence)
  );

  return {
    answer: finalAnswer,
    subtaskResults,
    totalTokensIn: totalOptimizedTokensIn,
    totalTokensOut,
    latencyMs: Date.now() - pipelineStart,
    tierUsed: maxTier,
    ...(tier0Source ? { tier0Source } : {}),
    ...(primaryComplexity ? { complexity: primaryComplexity } : {}),
    ...(highestTierSubtask?.tierResult.selectedModel
      ? { selectedModel: highestTierSubtask.tierResult.selectedModel }
      : {}),
    ...(highestTierSubtask?.tierResult.requestedModel
      ? { requestedModel: highestTierSubtask.tierResult.requestedModel }
      : {}),
    ...(highestTierSubtask?.tierResult.confirmedModel
      ? { confirmedModel: highestTierSubtask.tierResult.confirmedModel }
      : {}),
    ...(highestTierSubtask?.tierResult.provider
      ? { provider: highestTierSubtask.tierResult.provider }
      : {}),
    ...(highestTierSubtask?.tierResult.effectiveBaseUrl
      ? { effectiveBaseUrl: highestTierSubtask.tierResult.effectiveBaseUrl }
      : {}),
    ...(typeof highestTierSubtask?.tierResult.byokUsed === "boolean"
      ? { byokUsed: highestTierSubtask.tierResult.byokUsed }
      : {}),
    ...(highestTierSubtask?.tierResult.errorMessage
      ? { errorMessage: highestTierSubtask.tierResult.errorMessage }
      : {}),
    ...(highestTierSubtask?.tierResult.routingReason
      ? { routingReason: highestTierSubtask.tierResult.routingReason }
      : {}),
    intentCategory: primaryCategory as IntentCategory,
    wasDecomposed,
    subtaskCount: subtasks.length,
    degraded: anyDegraded,
    routingConfidence: minConfidence,
  };
}

// ---------------------------------------------------------------------------
// Naive (unoptimised) run — for /api/compare
// ---------------------------------------------------------------------------

const NAIVE_MODEL = "gpt-4o-mini"; // Strong model, no optimization

export async function runNaivePipeline(
  prompt: string,
  byok?: ByokContext
): Promise<NaiveResult> {
  const start = Date.now();

  let client: OpenAI;
  let model = NAIVE_MODEL;

  if (byok?.apiKey) {
    client = new OpenAI({
      apiKey: byok.apiKey,
      baseURL: byok.baseUrl ?? "https://api.openai.com/v1",
    });
    if (byok.model?.trim()) {
      model = byok.model.trim();
    } else if (byok.provider === "groq" || byok.baseUrl?.includes("groq.com")) {
      model = "openai/gpt-oss-120b";
    }
  } else {
    const pooledKey = process.env.OPENAI_API_KEY;
    if (!pooledKey) {
      // Fall back to Groq strong model if no OpenAI key
      client = getGroqClient();
      model = "openai/gpt-oss-120b";
    } else {
      client = new OpenAI({ apiKey: pooledKey });
    }
  }

  try {
    const response = await withRetry(() =>
      client.chat.completions.create({
        model,
        messages: [{ role: "user", content: prompt }],
        max_tokens: 2048, // generous, no cap
      })
    );

    const rawAnswer = response.choices[0]?.message?.content ?? "";
    const finishReason = response.choices[0]?.finish_reason ?? "unknown";
    const answer = postProcessAnswer(rawAnswer, "general");
    const tokensIn = response.usage?.prompt_tokens ?? estimateTokens(prompt);
    const rawTokensOut = response.usage?.completion_tokens ?? estimateTokens(answer);
    const reasoningTokens = Math.min(
      (response.usage as any)?.completion_tokens_details?.reasoning_tokens ?? 0,
      Math.max(0, rawTokensOut - 1)
    );
    const tokensOut = Math.max(estimateTokens(answer), rawTokensOut - reasoningTokens);

    // Empty-answer guard: if the model returned nothing useful, treat as failure
    if (!answer.trim()) {
      console.error(
        `[pipeline] Naive model returned empty answer.`,
        `model=${model}, raw length=${rawAnswer.length},`,
        `finish_reason=${finishReason}, completion_tokens=${rawTokensOut}`
      );
      return {
        answer: "Failed to get naive baseline response.",
        tokensIn,
        tokensOut: 0,
        costUsd: 0,
        latencyMs: Date.now() - start,
      };
    }

    return {
      answer,
      tokensIn,
      tokensOut,
      costUsd: estimateCostUsd(model, tokensIn, tokensOut),
      latencyMs: Date.now() - start,
    };
  } catch (err) {
    console.error("[pipeline] Naive run failed:", err);
    return {
      answer: "Failed to get naive baseline response.",
      tokensIn: estimateTokens(prompt),
      tokensOut: 0,
      costUsd: 0,
      latencyMs: Date.now() - start,
    };
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createEmptyOutput(prompt: string): OptimizedOutput {
  return {
    answer: "",
    subtaskResults: [],
    totalTokensIn: 0,
    totalTokensOut: 0,
    latencyMs: 0,
    tierUsed: 0,
    intentCategory: "general",
    wasDecomposed: false,
    subtaskCount: 0,
    degraded: false,
    routingConfidence: 0,
  };
}

export interface CompareSavingsInput {
  naive: {
    answer?: string | null;
    tokensIn?: number | null;
    tokensOut?: number | null;
    costUsd?: number | null;
  };
  optimized: {
    tokensIn?: number | null;
    tokensOut?: number | null;
    costUsd?: number | null;
    degraded?: boolean;
  };
}

export interface CompareSavingsResult {
  tokenSavingsPct: number | null;
  costSavingsPct: number | null;
  savingsValid: boolean;
  savingsInvalidReason?: string;
  isNaiveFailed: boolean;
}

/**
 * Compute token and cost savings safely.
 * Invalidates savings when naive failed, optimized degraded, usage/cost data is
 * missing/non-finite, or naive baseline denominators are <= 0.
 * Preserves legitimate 0-token/0-cost Tier 0 (cache or arithmetic) runs.
 */
export function computeCompareSavings(
  input: CompareSavingsInput
): CompareSavingsResult {
  const { naive, optimized } = input;
  const isNaiveFailed =
    !naive.answer?.trim() ||
    naive.answer.includes("Failed to get naive baseline response");

  if (isNaiveFailed) {
    return {
      tokenSavingsPct: null,
      costSavingsPct: null,
      savingsValid: false,
      savingsInvalidReason: "Naive baseline failed",
      isNaiveFailed: true,
    };
  }

  if (optimized.degraded) {
    return {
      tokenSavingsPct: null,
      costSavingsPct: null,
      savingsValid: false,
      savingsInvalidReason: "Optimized pipeline degraded",
      isNaiveFailed: false,
    };
  }

  const validToken = (v: unknown): v is number =>
    typeof v === "number" && Number.isFinite(v) && v >= 0;
  const validCost = (v: unknown): v is number =>
    typeof v === "number" && Number.isFinite(v) && v >= 0;

  let tokenSavingsPct: number | null = null;
  if (
    validToken(naive.tokensIn) &&
    validToken(naive.tokensOut) &&
    validToken(optimized.tokensIn) &&
    validToken(optimized.tokensOut)
  ) {
    const naiveTotal = naive.tokensIn + naive.tokensOut;
    const optTotal = optimized.tokensIn + optimized.tokensOut;
    if (naiveTotal > 0) {
      tokenSavingsPct = Math.max(0, ((naiveTotal - optTotal) / naiveTotal) * 100);
    }
  }

  let costSavingsPct: number | null = null;
  if (validCost(naive.costUsd) && validCost(optimized.costUsd) && naive.costUsd > 0) {
    costSavingsPct = Math.max(
      0,
      ((naive.costUsd - optimized.costUsd) / naive.costUsd) * 100
    );
  }

  const savingsValid = tokenSavingsPct !== null && costSavingsPct !== null;
  return {
    tokenSavingsPct,
    costSavingsPct,
    savingsValid,
    ...(savingsValid
      ? {}
      : { savingsInvalidReason: "Missing or zero baseline token/cost metrics" }),
    isNaiveFailed: false,
  };
}
