import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getAuthenticatedUser, verifyCsrfOrigin } from "@/lib/auth";
import {
  computeCompareSavings,
  estimateCostUsd,
  runNaivePipeline,
  runOptimizedPipeline,
} from "@/lib/engine/pipeline";
import { computeQualityPreservation } from "@/lib/engine/scorer";
import { validateAndNormalizeByok } from "@/lib/engine/byok";
import type { ByokContext, ConversationContextMessage } from "@/lib/engine/types";

const MAX_MESSAGE_CHARS = 16_000;

const QUERY_RUN_SELECT = {
  id: true,
  createdAt: true,
  userId: true,
  conversationId: true,
  messageId: true,
  prompt: true,
  naiveModel: true,
  naiveTokensIn: true,
  naiveTokensOut: true,
  naiveCostUsd: true,
  naiveLatencyMs: true,
  naiveAnswer: true,
  optimizedTokensIn: true,
  optimizedTokensOut: true,
  optimizedCostUsd: true,
  optimizedLatencyMs: true,
  optimizedAnswer: true,
  tierUsed: true,
  tier0Source: true,
  intentCategory: true,
  complexityLevel: true,
  complexityScore: true,
  selectedModel: true,
  requestedModel: true,
  confirmedModel: true,
  provider: true,
  effectiveBaseUrl: true,
  byokUsed: true,
  errorMessage: true,
  routingReason: true,
  wasDecomposed: true,
  subtaskCount: true,
  degraded: true,
  routingConfidence: true,
  qualityPreservation: true,
  tokenSavingsPct: true,
  costSavingsPct: true,
  savingsValid: true,
  savingsInvalidReason: true,
} as const;

function deriveConversationTitle(prompt: string): string {
  const singleLine = prompt.replace(/\s+/g, " ").trim();
  if (singleLine.length <= 60) return singleLine;
  return `${singleLine.slice(0, 57)}...`;
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const conversation = await prisma.conversation.findFirst({
    where: { id, userId: user.id },
    select: { id: true },
  });

  if (!conversation) {
    return NextResponse.json({ error: "Conversation not found." }, { status: 404 });
  }

  const messages = await prisma.message.findMany({
    where: { conversationId: conversation.id },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      role: true,
      content: true,
      queryRunId: true,
      tierUsed: true,
      tier0Source: true,
      intentCategory: true,
      complexityLevel: true,
      complexityScore: true,
      selectedModel: true,
      routingReason: true,
      degraded: true,
      tokensIn: true,
      tokensOut: true,
      costUsd: true,
      latencyMs: true,
      createdAt: true,
      queryRun: {
        select: QUERY_RUN_SELECT,
      },
    },
  });

  return NextResponse.json({ messages });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }

  const user = await getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const conversation = await prisma.conversation.findFirst({
    where: { id, userId: user.id },
    select: { id: true, title: true },
  });

  if (!conversation) {
    return NextResponse.json({ error: "Conversation not found." }, { status: 404 });
  }

  let body: {
    content?: unknown;
    role?: unknown;
    compareBaseline?: unknown;
    forceTier2?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  // Only the server may create assistant messages
  if (body.role !== undefined && body.role !== "user") {
    return NextResponse.json(
      { error: "Only user messages may be submitted." },
      { status: 400 }
    );
  }

  if (typeof body.content !== "string" || !body.content.trim()) {
    return NextResponse.json(
      { error: "Message content must be a non-empty string." },
      { status: 400 }
    );
  }

  if (body.content.length > MAX_MESSAGE_CHARS) {
    return NextResponse.json(
      { error: `Message exceeds ${MAX_MESSAGE_CHARS} characters.` },
      { status: 400 }
    );
  }

  const prompt = body.content.trim();
  const compareBaseline = body.compareBaseline === true;
  const forceTier2 = body.forceTier2 === true;

  // Optional request-scoped BYOK (never persisted or logged)
  const rawKey = req.headers.get("X-BYOK-Key");
  const rawBaseUrl = req.headers.get("X-BYOK-BaseURL");
  const rawModel = req.headers.get("X-BYOK-Model");
  const rawProvider = req.headers.get("X-BYOK-Provider");

  const byokValidation = validateAndNormalizeByok({
    apiKey: rawKey,
    baseUrl: rawBaseUrl,
    model: rawModel,
    provider: rawProvider,
    explicitlyEnabled: forceTier2,
  });
  if (byokValidation.error) {
    return NextResponse.json({ error: byokValidation.error }, { status: 400 });
  }
  const byok: ByokContext | undefined = byokValidation.byok;

  // Fetch recent conversation messages chronologically before inserting the new turn
  const priorMessages = await prisma.message.findMany({
    where: { conversationId: conversation.id },
    orderBy: { createdAt: "asc" },
    take: 20,
    select: { role: true, content: true },
  });

  const conversationContext: ConversationContextMessage[] = priorMessages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => ({
      role: m.role as "user" | "assistant",
      content: m.content,
    }));

  // Persist user message
  const userMessage = await prisma.message.create({
    data: {
      conversationId: conversation.id,
      role: "user",
      content: prompt,
    },
    select: {
      id: true,
      role: true,
      content: true,
      createdAt: true,
    },
  });

  // Execute Kifayat optimization pipeline (and optional naive baseline comparison)
  const [optimized, naive] = await Promise.all([
    runOptimizedPipeline(prompt, byok, conversationContext, { forceTier2 }),
    compareBaseline ? runNaivePipeline(prompt, byok) : Promise.resolve(null),
  ]);

  // If explicit Tier 2 BYOK test failed, surface the sanitized provider error without recording a successful Tier 2 turn
  if (forceTier2 && optimized.degraded) {
    await prisma.message.delete({ where: { id: userMessage.id } }).catch(() => {});
    return NextResponse.json(
      {
        error:
          optimized.errorMessage ||
          "Tier 2 BYOK provider request failed. Verify your API key, Base URL, and Model ID.",
        provider: optimized.provider,
        requestedModel: optimized.requestedModel,
        degraded: true,
      },
      { status: 502 }
    );
  }

  const tierModelFallback: Record<number, string> = {
    0: "openai/gpt-oss-20b",
    1: "openai/gpt-oss-20b",
    2: "gpt-4o-mini",
    3: "openai/gpt-oss-20b",
  };
  const costModel =
    optimized.selectedModel &&
    optimized.selectedModel !== "mathjs-ast" &&
    optimized.selectedModel !== "exact-match-cache"
      ? optimized.selectedModel
      : tierModelFallback[optimized.tierUsed] ?? "openai/gpt-oss-20b";
  const optimizedCostUsd =
    optimized.tierUsed === 0
      ? 0
      : estimateCostUsd(
          costModel,
          optimized.totalTokensIn,
          optimized.totalTokensOut
        );

  const assistantContent =
    optimized.answer.trim() ||
    "Unable to generate a response right now (all cascade tiers failed or returned empty). Please try again or configure a BYOK key.";

  let naiveModel: string | null = null;
  let naiveTokensIn = 0;
  let naiveTokensOut = 0;
  let naiveCostUsd = 0;
  let naiveLatencyMs = 0;
  let naiveAnswer = "";
  let qualityPreservation = 0;
  let tokenSavingsPct = 0;
  let costSavingsPct = 0;
  let savingsValid = false;
  let savingsInvalidReason: string | null =
    "Fast chat mode — no naive baseline executed";

  if (naive) {
    naiveModel = byok?.apiKey ? "gpt-4o" : "openai/gpt-oss-120b";
    naiveTokensIn = naive.tokensIn;
    naiveTokensOut = naive.tokensOut;
    naiveCostUsd = naive.costUsd;
    naiveLatencyMs = naive.latencyMs;
    naiveAnswer = naive.answer;

    const savings = computeCompareSavings({
      naive: {
        answer: naive.answer,
        tokensIn: naive.tokensIn,
        tokensOut: naive.tokensOut,
        costUsd: naive.costUsd,
      },
      optimized: {
        tokensIn: optimized.totalTokensIn,
        tokensOut: optimized.totalTokensOut,
        costUsd: optimizedCostUsd,
        degraded: optimized.degraded,
      },
    });
    savingsValid = savings.savingsValid;
    savingsInvalidReason = savings.savingsInvalidReason ?? null;
    tokenSavingsPct = savings.tokenSavingsPct ?? 0;
    costSavingsPct = savings.costSavingsPct ?? 0;
    qualityPreservation = savings.isNaiveFailed
      ? 0
      : await computeQualityPreservation(optimized.answer, naive.answer);
  }

  const nextTitle =
    conversation.title === "New Chat" && priorMessages.length === 0
      ? deriveConversationTitle(prompt)
      : conversation.title;

  // Atomically create QueryRun, Assistant Message, link messageId <-> queryRunId, and update Conversation
  const { assistantMessage, updatedConversation } = await prisma.$transaction(
    async (tx) => {
      const createdRun = await tx.queryRun.create({
        data: {
          userId: user.id,
          conversationId: conversation.id,
          prompt,
          naiveModel,
          naiveTokensIn,
          naiveTokensOut,
          naiveCostUsd,
          naiveLatencyMs,
          naiveAnswer,
          optimizedTokensIn: optimized.totalTokensIn,
          optimizedTokensOut: optimized.totalTokensOut,
          optimizedCostUsd,
          optimizedLatencyMs: optimized.latencyMs,
          optimizedAnswer: assistantContent,
          tierUsed: optimized.tierUsed,
          tier0Source: optimized.tier0Source ?? null,
          intentCategory: optimized.intentCategory,
          complexityLevel: optimized.complexity?.level ?? null,
          complexityScore: optimized.complexity?.score ?? null,
          selectedModel: optimized.selectedModel ?? null,
          requestedModel: optimized.requestedModel ?? null,
          confirmedModel: optimized.confirmedModel ?? null,
          provider: optimized.provider ?? null,
          effectiveBaseUrl: optimized.effectiveBaseUrl ?? null,
          byokUsed: Boolean(optimized.byokUsed),
          errorMessage: optimized.errorMessage ?? null,
          routingReason: optimized.routingReason ?? null,
          wasDecomposed: optimized.wasDecomposed,
          subtaskCount: optimized.subtaskCount,
          degraded: optimized.degraded,
          routingConfidence: optimized.routingConfidence,
          qualityPreservation,
          tokenSavingsPct,
          costSavingsPct,
          savingsValid,
          savingsInvalidReason,
        },
        select: { id: true },
      });

      const createdMsg = await tx.message.create({
        data: {
          conversationId: conversation.id,
          role: "assistant",
          content: assistantContent,
          queryRunId: createdRun.id,
          tierUsed: optimized.tierUsed,
          tier0Source: optimized.tier0Source ?? null,
          intentCategory: optimized.intentCategory,
          complexityLevel: optimized.complexity?.level ?? null,
          complexityScore: optimized.complexity?.score ?? null,
          selectedModel: optimized.selectedModel ?? null,
          routingReason: optimized.routingReason ?? null,
          degraded: optimized.degraded,
          tokensIn: optimized.totalTokensIn,
          tokensOut: optimized.totalTokensOut,
          costUsd: optimizedCostUsd,
          latencyMs: optimized.latencyMs,
        },
        select: { id: true },
      });

      const linkedRun = await tx.queryRun.update({
        where: { id: createdRun.id },
        data: { messageId: createdMsg.id },
        select: QUERY_RUN_SELECT,
      });

      const fullMsg = await tx.message.findUniqueOrThrow({
        where: { id: createdMsg.id },
        select: {
          id: true,
          role: true,
          content: true,
          queryRunId: true,
          tierUsed: true,
          tier0Source: true,
          intentCategory: true,
          complexityLevel: true,
          complexityScore: true,
          selectedModel: true,
          routingReason: true,
          degraded: true,
          tokensIn: true,
          tokensOut: true,
          costUsd: true,
          latencyMs: true,
          createdAt: true,
        },
      });

      const updatedConv = await tx.conversation.update({
        where: { id: conversation.id },
        data: {
          title: nextTitle,
          updatedAt: new Date(),
        },
        select: {
          id: true,
          title: true,
          updatedAt: true,
        },
      });

      return {
        assistantMessage: { ...fullMsg, queryRun: linkedRun },
        updatedConversation: updatedConv,
      };
    }
  );

  return NextResponse.json(
    {
      userMessage,
      assistantMessage,
      conversation: updatedConversation,
      metadata: {
        tierUsed: optimized.tierUsed,
        tier0Source: optimized.tier0Source,
        intentCategory: optimized.intentCategory,
        complexity: optimized.complexity,
        selectedModel: optimized.selectedModel,
        requestedModel: optimized.requestedModel,
        confirmedModel: optimized.confirmedModel,
        provider: optimized.provider,
        effectiveBaseUrl: optimized.effectiveBaseUrl,
        byokUsed: Boolean(optimized.byokUsed),
        errorMessage: optimized.errorMessage,
        routingReason: optimized.routingReason,
        degraded: optimized.degraded,
        tokensIn: optimized.totalTokensIn,
        tokensOut: optimized.totalTokensOut,
        costUsd: optimizedCostUsd,
        latencyMs: optimized.latencyMs,
        savingsValid,
        savingsInvalidReason,
        cacheHit: optimized.tierUsed === 0 && optimized.tier0Source === "cache",
      },
    },
    { status: 201 }
  );
}
