/**
 * POST /api/optimize
 *
 * Main endpoint: runs the prompt through the full Kifayat optimization pipeline.
 *
 * Request body:
 * {
 *   "prompt": string,        // required
 *   "context"?: string       // optional conversation context
 * }
 *
 * BYOK headers (optional, never persisted server-side):
 *   X-BYOK-Key: <api-key>
 *   X-BYOK-BaseURL: <optional-base-url>
 *
 * Response:
 * {
 *   "answer": string,
 *   "tokensIn": number,
 *   "tokensOut": number,
 *   "latencyMs": number,
 *   "tierUsed": 0|1|2|3,
 *   "intentCategory": string,
 *   "wasDecomposed": boolean,
 *   "degraded": boolean,
 *   "routingConfidenceNote": string   // disclaimer text, not the value
 * }
 */

import { NextRequest, NextResponse } from "next/server";
import { runOptimizedPipeline, estimateCostUsd } from "@/lib/engine/pipeline";
import {
  checkRateLimit,
  getAuthenticatedUser,
  getClientIp,
} from "@/lib/auth";
import { validateAndNormalizeByok } from "@/lib/engine/byok";
import type { ByokContext } from "@/lib/engine/types";

const MAX_DEMO_PROMPT_CHARS = 8000;
const MAX_AUTH_PROMPT_CHARS = 16000;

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
    if (!authUser) {
      const ip = getClientIp(req);
      const rl = checkRateLimit(`demo-optimize:${ip}`, 20, 60_000);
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

    // Extract BYOK context from headers only for authenticated users — never log or persist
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

    // Run the optimized pipeline
    const result = await runOptimizedPipeline(prompt, byok, undefined, { forceTier2 });
    if (forceTier2 && result.degraded) {
      return NextResponse.json(
        {
          error:
            result.errorMessage ||
            "Tier 2 BYOK provider request failed. Verify your API key, Base URL, and Model ID.",
          provider: result.provider,
          requestedModel: result.requestedModel,
          degraded: true,
        },
        { status: 502 }
      );
    }

    // Return response (note: we don't include the raw routingConfidence value
    // in the response — just a disclaimer note so callers know what it is)
    return NextResponse.json({
      answer: result.answer,
      tokensIn: result.totalTokensIn,
      tokensOut: result.totalTokensOut,
      latencyMs: result.latencyMs,
      tierUsed: result.tierUsed,
      ...(result.tier0Source ? { tier0Source: result.tier0Source } : {}),
      ...(result.complexity ? { complexity: result.complexity } : {}),
      ...(result.selectedModel ? { selectedModel: result.selectedModel } : {}),
      ...(result.requestedModel ? { requestedModel: result.requestedModel } : {}),
      ...(result.confirmedModel ? { confirmedModel: result.confirmedModel } : {}),
      ...(result.provider ? { provider: result.provider } : {}),
      ...(result.effectiveBaseUrl ? { effectiveBaseUrl: result.effectiveBaseUrl } : {}),
      byokUsed: Boolean(result.byokUsed),
      ...(result.errorMessage ? { errorMessage: result.errorMessage } : {}),
      ...(result.routingReason ? { routingReason: result.routingReason } : {}),
      cacheHit: result.tierUsed === 0 && result.tier0Source === "cache",
      intentCategory: result.intentCategory,
      wasDecomposed: result.wasDecomposed,
      subtaskCount: result.subtaskCount,
      degraded: result.degraded,
      routingConfidenceNote:
        "Routing confidence is an internal heuristic used for cascade escalation only. It is not a validated accuracy measure.",
    });
  } catch (err) {
    console.error("[/api/optimize]", err);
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
