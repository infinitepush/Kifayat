/**
 * Kifayat Engine — Cascade
 *
 * The main routing engine. Tries tiers in order, escalates on low confidence.
 *
 * Tier 0: Free instant heuristics
 *   - Safe arithmetic evaluation (mathjs AST, no eval())
 *   - Exact-match cache (in-memory, process-lifetime)
 *
 * Tier 1: Cheap fast hosted model (Groq llama-3.1-8b-instant)
 *   - Confidence-gated: escalates to Tier 2 if routing confidence < threshold
 *   - "Hard" intents (code, reasoning) skip-ahead to Tier 2 immediately
 *
 * Tier 2: Stronger model (BYOK key or pooled OpenAI key)
 *   - Used when Tier 1 confidence is low, or for hard intents
 *   - BYOK key injected per-request via headers, NEVER persisted server-side
 *
 * Tier 3: Free OSS fallback (Groq free-tier model)
 *   - Used when BYOK is absent/exhausted or Tier 2 also fails
 *   - Same as Tier 1 model — Groq's free tier is the safety net
 *
 * NOTE: Local Ollama is explicitly OUT OF SCOPE for the main demo path.
 * See PROJECT_MEMORY.md — "Exclude Ollama/local models from main demo path".
 *
 * Architecture inspired by THRIFT's cascade.py, rewritten in TypeScript with:
 * - General-purpose classifier (not a fixed task list)
 * - BYOK support
 * - Free-tier OSS fallback instead of local model
 */

import OpenAI from "openai";
import * as math from "mathjs";
import type {
  IntentCategory,
  OptimizedPrompt,
  TierResult,
  ByokContext,
  ComplexityResult,
  ConversationContextMessage,
} from "./types";
import { scoreRoutingConfidence } from "./confidence";
import { postProcessAnswer, estimateTokens } from "./optimizer";
import { normalizeProviderId, sanitizeProviderError } from "./byok";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const TIER1_MODEL = "openai/gpt-oss-20b"; // Groq cheap/fast
const TIER2_MODEL = "gpt-4o-mini"; // Default Tier 2 model (OpenAI or BYOK)
const TIER3_MODEL = "openai/gpt-oss-20b"; // Groq free fallback

// Confidence below this threshold → escalate to next tier
const CONFIDENCE_THRESHOLD = 0.65;

// "Hard" intents skip Tier 1 and go straight to Tier 2
// Rationale: these categories are reliably weak on small models, so don't waste a round-trip
const HARD_INTENTS: IntentCategory[] = ["code", "reasoning"];

// ---------------------------------------------------------------------------
// Exact-match cache (Tier 0)
// In-memory, keyed on the exact user prompt string (trimmed lowercase)
// MVP: exact-match only. Semantic cache is a future enhancement.
// ---------------------------------------------------------------------------

interface CacheEntry {
  answer: string;
  category: IntentCategory;
  cachedAt: number;
}

const EXACT_CACHE = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

function getCacheKey(prompt: string): string {
  return prompt.trim().toLowerCase().replace(/\s+/g, " ");
}

function getFromCache(prompt: string): CacheEntry | null {
  const key = getCacheKey(prompt);
  const entry = EXACT_CACHE.get(key);
  if (!entry) return null;
  if (Date.now() - entry.cachedAt > CACHE_TTL_MS) {
    EXACT_CACHE.delete(key);
    return null;
  }
  return entry;
}

export function setCache(
  prompt: string,
  answer: string,
  category: IntentCategory
): void {
  const key = getCacheKey(prompt);
  EXACT_CACHE.set(key, { answer, category, cachedAt: Date.now() });
}

export function clearCache(): void {
  EXACT_CACHE.clear();
}

// ---------------------------------------------------------------------------
// Tier 0: Safe arithmetic eval
// ---------------------------------------------------------------------------

/**
 * Try to evaluate the prompt as a pure arithmetic expression.
 * Uses mathjs (AST-based) — never eval(). Safe.
 *
 * Returns null if the prompt doesn't look like pure arithmetic.
 */
function tryArithmeticEval(prompt: string): string | null {
  const cleaned = prompt
    .trim()
    // Remove question-ifying language
    .replace(
      /^(what is|calculate|compute|evaluate|simplify|solve|what's|find)[\s:]+/i,
      ""
    )
    .replace(/[?.]$/, "")
    .replace(/\bthe\s+/gi, "")
    .replace(/square root of\s*([\d.]+)/i, "sqrt($1)")
    .replace(/([\d.]+)%\s*of\s*([\d.]+)/i, "$1% * $2")
    .trim();

  // Only attempt if it looks like an arithmetic expression
  if (!/^[\d\s+\-*/^%().sqrt]+$/i.test(cleaned)) return null;

  try {
    const result = math.evaluate(cleaned);
    if (typeof result === "number" && isFinite(result)) {
      return String(result);
    }
  } catch {
    // Not valid arithmetic — fall through
  }
  return null;
}

// ---------------------------------------------------------------------------
// Tier 0: Full heuristic handling
// ---------------------------------------------------------------------------

async function runTier0(
  prompt: string,
  category: IntentCategory,
  optimized: OptimizedPrompt,
  allowCache = true
): Promise<TierResult | null> {
  const start = Date.now();

  // 1. Exact-match cache (skipped when multi-turn conversation context is active)
  const cached = allowCache ? getFromCache(optimized.userPrompt) : null;
  if (cached) {
    return {
      answer: cached.answer,
      tokensIn: 0,
      tokensOut: 0,
      latencyMs: Date.now() - start,
      routingConfidence: 1.0,
      tier: 0,
      tier0Source: "cache",
      selectedModel: "exact-match-cache",
      routingReason: "Tier 0 exact-match cache hit",
      degraded: false,
    };
  }

  // 2. Safe arithmetic (math category only)
  if (category === "math") {
    const mathAnswer = tryArithmeticEval(optimized.userPrompt);
    if (mathAnswer !== null) {
      return {
        answer: mathAnswer,
        tokensIn: 0,
        tokensOut: 0,
        latencyMs: Date.now() - start,
        routingConfidence: 1.0,
        tier: 0,
        tier0Source: "arithmetic",
        selectedModel: "mathjs-ast",
        routingReason: "Tier 0 deterministic arithmetic evaluation",
        degraded: false,
      };
    }
  }

  // Nothing in Tier 0 handled it
  return null;
}

// ---------------------------------------------------------------------------
// Shared: call an OpenAI-compatible model
// ---------------------------------------------------------------------------

import { withRetry } from "./retry";

async function callModel(
  client: OpenAI,
  model: string,
  systemPrompt: string,
  userPrompt: string,
  maxTokens: number,
  category: IntentCategory,
  tierNum: 0 | 1 | 2 | 3,
  historyMessages?: ConversationContextMessage[]
): Promise<TierResult> {
  const start = Date.now();

  const messages: { role: "system" | "user" | "assistant"; content: string }[] = [
    { role: "system", content: systemPrompt },
    ...(historyMessages ?? []).map((m) => ({
      role: m.role,
      content: m.content,
    })),
    { role: "user", content: userPrompt },
  ];

  try {
    const response = await withRetry(() =>
      client.chat.completions.create({
        model,
        messages,
        max_tokens: maxTokens,
        temperature: category === "code" ? 0.1 : 0.3,
      })
    );

    const rawAnswer = response.choices[0]?.message?.content ?? "";
    const finishReason = response.choices[0]?.finish_reason ?? "unknown";
    const answer = postProcessAnswer(rawAnswer, category);

    // ── Empty-answer guard ───────────────────────────────────────────────────
    // If post-processing strips the entire response, the run is degraded.
    // This prevents silent "success" when the model returned only a preamble
    // (e.g. "Here is the code:\n") that got fully consumed by PREAMBLE_PATTERNS.
    // Also catches genuine model failures that return whitespace-only content.
    //
    // IMPORTANT: tokensOut here is 0, NOT response.usage?.completion_tokens.
    // The user received zero useful output tokens — reporting the raw API
    // completion_tokens (which can equal the max_tokens cap, e.g. 1024) would
    // create a false "1024 optimized output tokens" accounting anomaly.
    if (!answer.trim()) {
      console.error(
        `[cascade] Tier ${tierNum} post-processed answer is empty.`,
        `raw length=${rawAnswer.length},`,
        `raw preview=${JSON.stringify(rawAnswer.slice(0, 120))},`,
        `finish_reason=${finishReason},`,
        `completion_tokens=${response.usage?.completion_tokens}`
      );
      return {
        answer: "",
        tokensIn: response.usage?.prompt_tokens ?? 0,
        tokensOut: 0, // user received 0 useful output tokens
        latencyMs: Date.now() - start,
        routingConfidence: 0,
        tier: tierNum,
        requestedModel: model,
        selectedModel: model,
        errorMessage: "Provider returned an empty or malformed response.",
        degraded: true,
      };
    }

    // ── Token accounting ─────────────────────────────────────────────────────
    // reasoning_tokens: present on o-series models; 0 on standard models.
    // We subtract them because they are internal chain-of-thought tokens, not
    // output tokens the user receives. Clamped so subtraction never produces
    // a nonsensical near-zero value for non-reasoning models.
    const historyText = (historyMessages ?? []).map((m) => m.content).join("\n");
    const tokensIn =
      response.usage?.prompt_tokens ??
      estimateTokens(systemPrompt + historyText + userPrompt);
    const rawTokensOut = response.usage?.completion_tokens ?? estimateTokens(answer);
    const reasoningTokens = Math.min(
      (response.usage as any)?.completion_tokens_details?.reasoning_tokens ?? 0,
      Math.max(0, rawTokensOut - 1) // never subtract more than (rawTokensOut - 1)
    );
    const effectiveTokensOut = Math.max(
      estimateTokens(answer),
      rawTokensOut - reasoningTokens
    );

    const confidence = scoreRoutingConfidence(answer, category);

    // Cache successful responses (only for single-turn context-free prompts)
    if (confidence >= CONFIDENCE_THRESHOLD && (!historyMessages || historyMessages.length === 0)) {
      setCache(userPrompt, answer, category);
    }

    const confirmedModel =
      typeof response.model === "string" && response.model.trim()
        ? response.model.trim()
        : undefined;

    return {
      answer,
      tokensIn,
      tokensOut: effectiveTokensOut,
      latencyMs: Date.now() - start,
      routingConfidence: confidence,
      tier: tierNum,
      requestedModel: model,
      confirmedModel,
      selectedModel: confirmedModel ?? model,
      degraded: false,
    };
  } catch (err: any) {
    const safeError = sanitizeProviderError(err);
    console.error(`[cascade] Tier ${tierNum} model call failed:`, safeError);

    // ── Groq failed_generation recovery ─────────────────────────────────────
    // Groq's proxy sometimes returns 400 "Tool choice is none, but model called a tool"
    // when gpt-oss models output internal JSON formatting (e.g. {"name": "assistant<|channel|>final", "arguments": ...}).
    // The actual response content is intact inside err.error.failed_generation.
    const failedGen = err?.error?.failed_generation;
    if (failedGen && typeof failedGen === "string") {
      let extracted = "";
      try {
        const parsed = JSON.parse(failedGen);
        extracted = parsed.arguments || parsed.content || "";
      } catch {
        const argMatch = failedGen.match(/"arguments"\s*:\s*([\s\S]*)/i);
        if (argMatch) {
          extracted = argMatch[1].replace(/\}$/, "").trim();
        }
      }

      if (extracted) {
        const cleanAnswer = postProcessAnswer(extracted, category);
        if (cleanAnswer.trim()) {
          console.log(`[cascade] Tier ${tierNum} recovered answer from Groq failed_generation (len=${cleanAnswer.length})`);
          const confidence = scoreRoutingConfidence(cleanAnswer, category);
          return {
            answer: cleanAnswer,
            tokensIn: responseTokensInFallback(err, systemPrompt, userPrompt),
            tokensOut: estimateTokens(cleanAnswer),
            latencyMs: Date.now() - start,
            routingConfidence: confidence,
            tier: tierNum,
            requestedModel: model,
            selectedModel: model,
            degraded: false,
          };
        }
      }
    }

    // Return degraded result — never crash
    return {
      answer: "",
      tokensIn: 0,
      tokensOut: 0,
      latencyMs: Date.now() - start,
      routingConfidence: 0,
      tier: tierNum,
      requestedModel: model,
      selectedModel: model,
      errorMessage: safeError,
      degraded: true,
    };
  }
}

function responseTokensInFallback(err: any, sysPrompt: string, userPrompt: string): number {
  return err?.error?.usage?.prompt_tokens ?? estimateTokens(sysPrompt + userPrompt);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface CascadeInput {
  optimizedPrompt: OptimizedPrompt;
  category: IntentCategory;
  complexity?: ComplexityResult;
  conversationContext?: ConversationContextMessage[];
  byok?: ByokContext;
  forceTier2?: boolean;
  groqClient: OpenAI;
  tier2Client?: OpenAI; // pooled Tier 2 client (if no BYOK)
  tier2ClientOverride?: OpenAI; // injected client for deterministic tests
}

/**
 * Run the full cascade for a single subtask.
 *
 * Tries tiers in order (0 → 1 → 2 → 3), escalating on low confidence.
 * Uses complexity-aware routing (high, or medium+hard-intent, skips Tier 1;
 * low complexity always tries Tier 1 first).
 * Always returns a well-formed result — never throws.
 */
export async function runCascade(input: CascadeInput): Promise<TierResult> {
  const {
    optimizedPrompt,
    category,
    complexity,
    conversationContext,
    byok,
    forceTier2,
    groqClient,
  } = input;
  const { userPrompt, systemPrompt, maxTokens } = optimizedPrompt;
  const hasHistory = Boolean(conversationContext && conversationContext.length > 0);

  let tier2Client: OpenAI | null = null;
  if (input.tier2ClientOverride) {
    tier2Client = input.tier2ClientOverride;
  } else if (byok?.apiKey) {
    tier2Client = new OpenAI({
      apiKey: byok.apiKey,
      baseURL: byok.baseUrl ?? "https://api.openai.com/v1",
    });
  } else if (input.tier2Client) {
    tier2Client = input.tier2Client;
  }

  const tier2Model = byok?.model?.trim() || TIER2_MODEL;
  const tier2Provider = byok?.apiKey
    ? normalizeProviderId(byok.provider, byok.baseUrl)
    : input.tier2Client
    ? "openai"
    : undefined;
  const tier2BaseUrl = byok?.apiKey
    ? byok.baseUrl ?? "https://api.openai.com/v1"
    : input.tier2Client
    ? "https://api.openai.com/v1"
    : undefined;

  // Explicit Tier 2 BYOK testing route (authenticated override)
  if (forceTier2) {
    if (!tier2Client) {
      return {
        answer: "",
        tokensIn: 0,
        tokensOut: 0,
        latencyMs: 0,
        routingConfidence: 0,
        tier: 2,
        requestedModel: tier2Model,
        selectedModel: tier2Model,
        provider: tier2Provider,
        effectiveBaseUrl: tier2BaseUrl,
        byokUsed: Boolean(byok?.apiKey),
        errorMessage: "Tier 2 BYOK configuration is required when forceTier2 is enabled.",
        routingReason: "Explicit Tier 2 BYOK test rejected (missing Tier 2 client)",
        degraded: true,
      };
    }

    const tier2 = await callModel(
      tier2Client,
      tier2Model,
      systemPrompt,
      userPrompt,
      maxTokens,
      category,
      2,
      conversationContext
    );

    if (!tier2.degraded) {
      return {
        ...tier2,
        provider: tier2Provider,
        effectiveBaseUrl: tier2BaseUrl,
        byokUsed: Boolean(byok?.apiKey),
        routingReason: "BYOK / Explicit Tier 2 route",
      };
    }

    return {
      ...tier2,
      tier: 2,
      provider: tier2Provider,
      effectiveBaseUrl: tier2BaseUrl,
      byokUsed: Boolean(byok?.apiKey),
      routingReason: `Explicit Tier 2 BYOK (${tier2Model}) failed: ${tier2.errorMessage ?? "unknown error"}`,
      degraded: true,
    };
  }

  // ── Tier 0: Free heuristics ──────────────────────────────────────────────
  const tier0 = await runTier0(userPrompt, category, optimizedPrompt, !hasHistory);
  if (tier0) return { ...tier0, byokUsed: false };

  // Complexity-aware Tier 1 skip policy (Task 12 approved):
  //   - low complexity: always try Tier 1 (even for code/reasoning)
  //   - medium complexity: skip Tier 1 only for HARD_INTENTS (code/reasoning)
  //   - high complexity: skip Tier 1 regardless of intent
  //   - fallback when complexity not provided: legacy HARD_INTENTS check
  const isHardIntent = HARD_INTENTS.includes(category);
  const skipTier1 = complexity
    ? complexity.level === "high" || (complexity.level === "medium" && isHardIntent)
    : isHardIntent;

  let tier1Escalated = false;

  // ── Tier 1: Cheap model ──────────────────────────────────────────────────
  if (!skipTier1) {
    const tier1 = await callModel(
      groqClient,
      TIER1_MODEL,
      systemPrompt,
      userPrompt,
      maxTokens,
      category,
      1,
      conversationContext
    );

    if (tier1.routingConfidence >= CONFIDENCE_THRESHOLD && !tier1.degraded) {
      return {
        ...tier1,
        provider: "groq",
        effectiveBaseUrl: "https://api.groq.com/openai/v1",
        byokUsed: false,
        routingReason: complexity
          ? `Complexity ${complexity.level} (${complexity.score.toFixed(2)}) routed to Tier 1`
          : "Tier 1 cleared confidence threshold",
      };
    }

    tier1Escalated = true;
    // Low confidence — escalate to Tier 2/3
  }

  // ── Tier 2: Stronger model (BYOK or pooled key) ──────────────────────────
  let tier2Failed = false;
  let tier2Error: string | undefined;

  const skipReason = complexity
    ? complexity.level === "high"
      ? `High complexity (${complexity.score.toFixed(2)}) skipped Tier 1`
      : `Medium ${category} (${complexity.score.toFixed(2)}) skipped Tier 1`
    : `Hard intent (${category}) skipped Tier 1`;

  if (tier2Client) {
    const tier2 = await callModel(
      tier2Client,
      tier2Model,
      systemPrompt,
      userPrompt,
      maxTokens,
      category,
      2,
      conversationContext
    );

    if (!tier2.degraded) {
      const byokTag = byok?.apiKey ? " (BYOK)" : "";
      return {
        ...tier2,
        provider: tier2Provider,
        effectiveBaseUrl: tier2BaseUrl,
        byokUsed: Boolean(byok?.apiKey),
        routingReason: tier1Escalated
          ? `Tier 1 escalated on low confidence → Tier 2${byokTag}`
          : `${skipReason} → Tier 2${byokTag}`,
      };
    }
    tier2Failed = true;
    tier2Error = tier2.errorMessage;
  }

  // ── Tier 3: Free OSS fallback ─────────────────────────────────────────────
  // Uses the same Groq client but a potentially different model.
  // This is the "always-on" safety net — no key needed beyond GROQ_API_KEY.
  //
  // IMPORTANT: Use maxTokens directly (the per-intent budget from INTENT_MAX_TOKENS).
  // Do NOT apply an artificial cap below maxTokens. The gpt-oss-* models on Groq
  // return empty content when given insufficient budget for complex prompts (e.g.
  // code algorithms). The intent budget is the authoritative cap.
  const tier3 = await callModel(
    groqClient,
    TIER3_MODEL,
    systemPrompt,
    userPrompt,
    Math.min(maxTokens, 8192), // honour intent budget; 8192 = Groq model context limit
    category,
    3,
    conversationContext
  );

  const fallbackCause = tier2Failed
    ? `Tier 2 failed${byok?.apiKey ? ` (BYOK ${tier2Model})` : ""}${tier2Error ? ` — ${tier2Error}` : ""} → Tier 3 fallback`
    : tier1Escalated
    ? "Tier 1 escalated (no Tier 2 key) → Tier 3 fallback"
    : `${skipReason} (no Tier 2 key) → Tier 3 fallback`;

  return {
    ...tier3,
    provider: "groq",
    effectiveBaseUrl: "https://api.groq.com/openai/v1",
    byokUsed: false,
    ...(tier2Error && !tier3.errorMessage ? { errorMessage: tier2Error } : {}),
    routingReason: fallbackCause,
  };
}

