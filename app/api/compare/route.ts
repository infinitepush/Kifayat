/**
 * POST /api/compare
 *
 * The demo endpoint: runs the same prompt through BOTH:
 *   1. The naive (unoptimized) path — direct call to a strong model
 *   2. The full Kifayat optimization pipeline
 *
 * Then computes and returns side-by-side metrics, including the quality-preservation
 * score (cosine similarity of embeddings).
 *
 * This endpoint powers the before/after dashboard visualization.
 *
 * Request body: { "prompt": string }
 * BYOK headers: X-BYOK-Key, X-BYOK-BaseURL (optional)
 *
 * Response: CompareOutput (see types.ts)
 */

import { NextRequest, NextResponse } from "next/server";
import {
  runOptimizedPipeline,
  runNaivePipeline,
  estimateCostUsd,
  computeCompareSavings,
} from "@/lib/engine/pipeline";
import { computeQualityPreservation } from "@/lib/engine/scorer";
import { prisma } from "@/lib/db";
import {
  checkRateLimit,
  getAuthenticatedUser,
  getClientIp,
} from "@/lib/auth";
import { validateAndNormalizeByok } from "@/lib/engine/byok";
import type { ByokContext } from "@/lib/engine/types";

const MAX_DEMO_PROMPT_CHARS = 8000;
const MAX_AUTH_PROMPT_CHARS = 16000;

// Tier → model name (for cost calculation)
const TIER_MODELS: Record<number, string> = {
  0: "openai/gpt-oss-20b",
  1: "openai/gpt-oss-20b",
  2: "gpt-4o-mini",
  3: "openai/gpt-oss-20b",
};

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const prompt: string = body?.prompt ?? "";

    if (!prompt?.trim()) {
      return NextResponse.json(
        { error: "prompt is required and must not be empty" },
        { status: 400 }
      );
    }

    const authUser = await getAuthenticatedUser(req);

    // Rate-limit anonymous demo requests (never trust client-supplied userId)
    if (!authUser) {
      const ip = getClientIp(req);
      const rl = checkRateLimit(`demo-compare:${ip}`, 15, 60_000);
      if (!rl.allowed) {
        return NextResponse.json(
          { error: "Demo rate limit exceeded. Sign in or wait a moment before trying again." },
          { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
        );
      }
    }

    const maxLen = authUser ? MAX_AUTH_PROMPT_CHARS : MAX_DEMO_PROMPT_CHARS;
    if (prompt.length > maxLen) {
      return NextResponse.json(
        { error: `Prompt exceeds maximum length of ${maxLen} characters.` },
        { status: 400 }
      );
    }

    // Extract BYOK only for authenticated users — never logged or stored
    const forceTier2 = Boolean(authUser && body?.forceTier2 === true);
    let byok: ByokContext | undefined;
    if (authUser) {
      const byokValidation = validateAndNormalizeByok({
        apiKey: req.headers.get("X-BYOK-Key"),
        baseUrl: req.headers.get("X-BYOK-BaseURL"),
        model: req.headers.get("X-BYOK-Model"),
        provider: req.headers.get("X-BYOK-Provider"),
        explicitlyEnabled: forceTier2,
      });
      if (byokValidation.error) {
        return NextResponse.json({ error: byokValidation.error }, { status: 400 });
      }
      byok = byokValidation.byok;
    }

    // Run both paths in parallel for speed
    const [naiveResult, optimizedResult] = await Promise.all([
      runNaivePipeline(prompt, byok),
      runOptimizedPipeline(prompt, byok, undefined, { forceTier2 }),
    ]);

    if (forceTier2 && optimizedResult.degraded) {
      return NextResponse.json(
        {
          error:
            optimizedResult.errorMessage ||
            "Tier 2 BYOK provider request failed. Verify your API key, Base URL, and Model ID.",
          provider: optimizedResult.provider,
          requestedModel: optimizedResult.requestedModel,
          degraded: true,
        },
        { status: 502 }
      );
    }

    const optimizedModel =
      optimizedResult.selectedModel ||
      TIER_MODELS[optimizedResult.tierUsed] ||
      "openai/gpt-oss-20b";
    const optimizedCostUsd = estimateCostUsd(
      optimizedModel,
      optimizedResult.totalTokensIn,
      optimizedResult.totalTokensOut
    );

    const savings = computeCompareSavings({
      naive: {
        answer: naiveResult.answer,
        tokensIn: naiveResult.tokensIn,
        tokensOut: naiveResult.tokensOut,
        costUsd: naiveResult.costUsd,
      },
      optimized: {
        tokensIn: optimizedResult.totalTokensIn,
        tokensOut: optimizedResult.totalTokensOut,
        costUsd: optimizedCostUsd,
        degraded: optimizedResult.degraded,
      },
    });

    // Compute quality-preservation score
    const qualityPreservation = savings.isNaiveFailed
      ? 0
      : await computeQualityPreservation(
          optimizedResult.answer,
          naiveResult.answer
        );

    const tokenSavingsPct = savings.tokenSavingsPct;
    const costSavingsPct = savings.costSavingsPct;
    const isDegraded = optimizedResult.degraded || savings.isNaiveFailed;

    const naiveModel = byok?.apiKey ? "gpt-4o" : "openai/gpt-oss-120b";

    // Persist run to database (best-effort)
    let runId = `run_${Date.now()}`;
    const createdAt = new Date().toISOString();
    try {
      const created = await prisma.queryRun.create({
        data: {
          prompt,
          naiveModel,
          naiveTokensIn: naiveResult.tokensIn,
          naiveTokensOut: naiveResult.tokensOut,
          naiveCostUsd: naiveResult.costUsd,
          naiveLatencyMs: naiveResult.latencyMs,
          naiveAnswer: naiveResult.answer,
          optimizedTokensIn: optimizedResult.totalTokensIn,
          optimizedTokensOut: optimizedResult.totalTokensOut,
          optimizedCostUsd,
          optimizedLatencyMs: optimizedResult.latencyMs,
          optimizedAnswer: optimizedResult.answer,
          userId: authUser?.id ?? null,
          tierUsed: optimizedResult.tierUsed,
          tier0Source: optimizedResult.tier0Source ?? null,
          intentCategory: optimizedResult.intentCategory,
          complexityLevel: optimizedResult.complexity?.level ?? null,
          complexityScore: optimizedResult.complexity?.score ?? null,
          selectedModel: optimizedResult.selectedModel ?? null,
          requestedModel: optimizedResult.requestedModel ?? null,
          confirmedModel: optimizedResult.confirmedModel ?? null,
          provider: optimizedResult.provider ?? null,
          effectiveBaseUrl: optimizedResult.effectiveBaseUrl ?? null,
          byokUsed: Boolean(optimizedResult.byokUsed),
          errorMessage: optimizedResult.errorMessage ?? null,
          routingReason: optimizedResult.routingReason ?? null,
          wasDecomposed: optimizedResult.wasDecomposed,
          subtaskCount: optimizedResult.subtaskCount,
          degraded: isDegraded,
          routingConfidence: optimizedResult.routingConfidence,
          qualityPreservation,
          tokenSavingsPct: tokenSavingsPct ?? 0,
          costSavingsPct: costSavingsPct ?? 0,
          savingsValid: savings.savingsValid,
          savingsInvalidReason: savings.savingsInvalidReason ?? null,
        },
      });
      runId = created.id;
    } catch (dbErr) {
      // Database failure should not break the API response
      console.error("[/api/compare] DB write failed:", dbErr);
    }

    const runRecord = {
      id: runId,
      createdAt,
      prompt,
      naiveModel,
      naiveTokensIn: naiveResult.tokensIn,
      naiveTokensOut: naiveResult.tokensOut,
      naiveCostUsd: naiveResult.costUsd,
      naiveLatencyMs: naiveResult.latencyMs,
      naiveAnswer: naiveResult.answer,
      optimizedTokensIn: optimizedResult.totalTokensIn,
      optimizedTokensOut: optimizedResult.totalTokensOut,
      optimizedCostUsd,
      optimizedLatencyMs: optimizedResult.latencyMs,
      optimizedAnswer: optimizedResult.answer,
      tierUsed: optimizedResult.tierUsed,
      ...(optimizedResult.tier0Source ? { tier0Source: optimizedResult.tier0Source } : {}),
      ...(optimizedResult.complexity ? { complexity: optimizedResult.complexity } : {}),
      ...(optimizedResult.selectedModel ? { selectedModel: optimizedResult.selectedModel } : {}),
      ...(optimizedResult.requestedModel ? { requestedModel: optimizedResult.requestedModel } : {}),
      ...(optimizedResult.confirmedModel ? { confirmedModel: optimizedResult.confirmedModel } : {}),
      ...(optimizedResult.provider ? { provider: optimizedResult.provider } : {}),
      ...(optimizedResult.effectiveBaseUrl ? { effectiveBaseUrl: optimizedResult.effectiveBaseUrl } : {}),
      byokUsed: Boolean(optimizedResult.byokUsed),
      ...(optimizedResult.errorMessage ? { errorMessage: optimizedResult.errorMessage } : {}),
      ...(optimizedResult.routingReason ? { routingReason: optimizedResult.routingReason } : {}),
      intentCategory: optimizedResult.intentCategory,
      wasDecomposed: optimizedResult.wasDecomposed,
      subtaskCount: optimizedResult.subtaskCount,
      degraded: isDegraded,
      routingConfidence: optimizedResult.routingConfidence,
      qualityPreservation,
      tokenSavingsPct,
      costSavingsPct,
      savingsValid: savings.savingsValid,
    };

    const cacheHit =
      optimizedResult.tierUsed === 0 && optimizedResult.tier0Source === "cache";

    return NextResponse.json({
      naive: {
        answer: naiveResult.answer,
        tokensIn: naiveResult.tokensIn,
        tokensOut: naiveResult.tokensOut,
        costUsd: naiveResult.costUsd,
        latencyMs: naiveResult.latencyMs,
      },
      optimized: {
        answer: optimizedResult.answer,
        tokensIn: optimizedResult.totalTokensIn,
        tokensOut: optimizedResult.totalTokensOut,
        costUsd: optimizedCostUsd,
        latencyMs: optimizedResult.latencyMs,
        tierUsed: optimizedResult.tierUsed,
        ...(optimizedResult.tier0Source ? { tier0Source: optimizedResult.tier0Source } : {}),
        ...(optimizedResult.complexity ? { complexity: optimizedResult.complexity } : {}),
        ...(optimizedResult.selectedModel ? { selectedModel: optimizedResult.selectedModel } : {}),
        ...(optimizedResult.requestedModel ? { requestedModel: optimizedResult.requestedModel } : {}),
        ...(optimizedResult.confirmedModel ? { confirmedModel: optimizedResult.confirmedModel } : {}),
        ...(optimizedResult.provider ? { provider: optimizedResult.provider } : {}),
        ...(optimizedResult.effectiveBaseUrl ? { effectiveBaseUrl: optimizedResult.effectiveBaseUrl } : {}),
        byokUsed: Boolean(optimizedResult.byokUsed),
        ...(optimizedResult.errorMessage ? { errorMessage: optimizedResult.errorMessage } : {}),
        ...(optimizedResult.routingReason ? { routingReason: optimizedResult.routingReason } : {}),
        cacheHit,
        intentCategory: optimizedResult.intentCategory,
        wasDecomposed: optimizedResult.wasDecomposed,
        degraded: optimizedResult.degraded,
      },
      qualityPreservation,
      tokenSavingsPct,
      costSavingsPct,
      savingsValid: savings.savingsValid,
      ...(savings.savingsInvalidReason
        ? { savingsInvalidReason: savings.savingsInvalidReason }
        : {}),
      routingConfidenceNote:
        "Internal routing confidence is not exposed here. See /api/optimize for details.",
      run: runRecord,
    });
  } catch (err) {
    console.error("[/api/compare]", err);
    return NextResponse.json(
      {
        error: "Internal server error",
        details:
          process.env.NODE_ENV === "development" ? String(err) : undefined,
      },
      { status: 500 }
    );
  }
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
