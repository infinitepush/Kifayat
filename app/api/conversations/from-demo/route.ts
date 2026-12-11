import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getAuthenticatedUser, verifyCsrfOrigin } from "@/lib/auth";

export async function POST(req: NextRequest) {
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }

  const user = await getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: {
    runId?: unknown;
    prompt?: unknown;
    optimizedAnswer?: unknown;
    tierUsed?: unknown;
    tier0Source?: unknown;
    intentCategory?: unknown;
    complexityLevel?: unknown;
    complexityScore?: unknown;
    selectedModel?: unknown;
    routingReason?: unknown;
    degraded?: unknown;
    optimizedTokensIn?: unknown;
    optimizedTokensOut?: unknown;
    optimizedCostUsd?: unknown;
    optimizedLatencyMs?: unknown;
    naiveModel?: unknown;
    naiveTokensIn?: unknown;
    naiveTokensOut?: unknown;
    naiveCostUsd?: unknown;
    naiveLatencyMs?: unknown;
    naiveAnswer?: unknown;
    qualityPreservation?: unknown;
    tokenSavingsPct?: unknown;
    costSavingsPct?: unknown;
    savingsValid?: unknown;
    savingsInvalidReason?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const runId = typeof body.runId === "string" ? body.runId.trim() : "";

  const result = await prisma.$transaction(async (tx) => {
    // Prefer linking an existing QueryRun already owned by this authenticated user (no duplicate QueryRun)
    if (runId) {
      const existingRun = await tx.queryRun.findFirst({
        where: { id: runId, userId: user.id },
      });
      if (existingRun) {
        const title =
          existingRun.prompt.replace(/\s+/g, " ").trim().slice(0, 60) ||
          "Demo Continuation";
        const conversation = await tx.conversation.create({
          data: { userId: user.id, title },
          select: { id: true, title: true },
        });
        await tx.message.create({
          data: {
            conversationId: conversation.id,
            role: "user",
            content: existingRun.prompt,
          },
        });
        const assistantMessage = await tx.message.create({
          data: {
            conversationId: conversation.id,
            role: "assistant",
            content:
              existingRun.optimizedAnswer ||
              "Unable to generate a response.",
            queryRunId: existingRun.id,
            tierUsed: existingRun.tierUsed,
            tier0Source: existingRun.tier0Source,
            intentCategory: existingRun.intentCategory,
            complexityLevel: existingRun.complexityLevel,
            complexityScore: existingRun.complexityScore,
            selectedModel: existingRun.selectedModel,
            routingReason: existingRun.routingReason,
            degraded: existingRun.degraded,
            tokensIn: existingRun.optimizedTokensIn,
            tokensOut: existingRun.optimizedTokensOut,
            costUsd: existingRun.optimizedCostUsd,
            latencyMs: existingRun.optimizedLatencyMs,
          },
          select: { id: true },
        });
        await tx.queryRun.update({
          where: { id: existingRun.id },
          data: {
            conversationId: conversation.id,
            messageId: assistantMessage.id,
          },
        });
        return {
          conversationId: conversation.id,
          messageId: assistantMessage.id,
        };
      }
    }

    // Fallback when runId was not persisted under this user (e.g. user ran demo before signing in)
    if (
      typeof body.prompt !== "string" ||
      !body.prompt.trim() ||
      typeof body.optimizedAnswer !== "string"
    ) {
      return null;
    }

    const prompt = body.prompt.trim().slice(0, 16_000);
    const title = prompt.replace(/\s+/g, " ").slice(0, 60);
    const conversation = await tx.conversation.create({
      data: { userId: user.id, title },
      select: { id: true, title: true },
    });

    await tx.message.create({
      data: {
        conversationId: conversation.id,
        role: "user",
        content: prompt,
      },
    });

    const tierUsed = typeof body.tierUsed === "number" ? body.tierUsed : 3;
    const optimizedTokensIn =
      typeof body.optimizedTokensIn === "number" ? body.optimizedTokensIn : 0;
    const optimizedTokensOut =
      typeof body.optimizedTokensOut === "number" ? body.optimizedTokensOut : 0;
    const optimizedCostUsd =
      typeof body.optimizedCostUsd === "number" ? body.optimizedCostUsd : 0;
    const optimizedLatencyMs =
      typeof body.optimizedLatencyMs === "number" ? body.optimizedLatencyMs : 0;
    const intentCategory =
      typeof body.intentCategory === "string" ? body.intentCategory : "general";

    const createdRun = await tx.queryRun.create({
      data: {
        userId: user.id,
        conversationId: conversation.id,
        prompt,
        naiveModel: typeof body.naiveModel === "string" ? body.naiveModel : null,
        naiveTokensIn:
          typeof body.naiveTokensIn === "number" ? body.naiveTokensIn : 0,
        naiveTokensOut:
          typeof body.naiveTokensOut === "number" ? body.naiveTokensOut : 0,
        naiveCostUsd:
          typeof body.naiveCostUsd === "number" ? body.naiveCostUsd : 0,
        naiveLatencyMs:
          typeof body.naiveLatencyMs === "number" ? body.naiveLatencyMs : 0,
        naiveAnswer:
          typeof body.naiveAnswer === "string" ? body.naiveAnswer : "",
        optimizedTokensIn,
        optimizedTokensOut,
        optimizedCostUsd,
        optimizedLatencyMs,
        optimizedAnswer: body.optimizedAnswer,
        tierUsed,
        tier0Source:
          typeof body.tier0Source === "string" ? body.tier0Source : null,
        intentCategory,
        complexityLevel:
          typeof body.complexityLevel === "string" ? body.complexityLevel : null,
        complexityScore:
          typeof body.complexityScore === "number" ? body.complexityScore : null,
        selectedModel:
          typeof body.selectedModel === "string" ? body.selectedModel : null,
        routingReason:
          typeof body.routingReason === "string" ? body.routingReason : null,
        wasDecomposed: false,
        subtaskCount: 1,
        degraded: Boolean(body.degraded),
        routingConfidence: 0.9,
        qualityPreservation:
          typeof body.qualityPreservation === "number"
            ? body.qualityPreservation
            : 0,
        tokenSavingsPct:
          typeof body.tokenSavingsPct === "number" ? body.tokenSavingsPct : 0,
        costSavingsPct:
          typeof body.costSavingsPct === "number" ? body.costSavingsPct : 0,
        savingsValid: Boolean(body.savingsValid),
        savingsInvalidReason:
          typeof body.savingsInvalidReason === "string"
            ? body.savingsInvalidReason
            : null,
      },
      select: { id: true },
    });

    const assistantMessage = await tx.message.create({
      data: {
        conversationId: conversation.id,
        role: "assistant",
        content: body.optimizedAnswer,
        queryRunId: createdRun.id,
        tierUsed,
        tier0Source:
          typeof body.tier0Source === "string" ? body.tier0Source : null,
        intentCategory,
        complexityLevel:
          typeof body.complexityLevel === "string" ? body.complexityLevel : null,
        complexityScore:
          typeof body.complexityScore === "number" ? body.complexityScore : null,
        selectedModel:
          typeof body.selectedModel === "string" ? body.selectedModel : null,
        routingReason:
          typeof body.routingReason === "string" ? body.routingReason : null,
        degraded: Boolean(body.degraded),
        tokensIn: optimizedTokensIn,
        tokensOut: optimizedTokensOut,
        costUsd: optimizedCostUsd,
        latencyMs: optimizedLatencyMs,
      },
      select: { id: true },
    });

    await tx.queryRun.update({
      where: { id: createdRun.id },
      data: { messageId: assistantMessage.id },
    });

    return {
      conversationId: conversation.id,
      messageId: assistantMessage.id,
    };
  });

  if (!result) {
    return NextResponse.json(
      { error: "Missing valid demo run data." },
      { status: 400 }
    );
  }

  return NextResponse.json(result, { status: 201 });
}
