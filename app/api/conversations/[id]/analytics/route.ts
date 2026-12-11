import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getAuthenticatedUser } from "@/lib/auth";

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
    select: { id: true, title: true },
  });

  if (!conversation) {
    return NextResponse.json({ error: "Conversation not found." }, { status: 404 });
  }

  const runs = await prisma.queryRun.findMany({
    where: { userId: user.id, conversationId: conversation.id },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      createdAt: true,
      optimizedTokensIn: true,
      optimizedTokensOut: true,
      optimizedCostUsd: true,
      optimizedLatencyMs: true,
      tierUsed: true,
      tier0Source: true,
      intentCategory: true,
      complexityLevel: true,
      selectedModel: true,
      degraded: true,
      qualityPreservation: true,
      tokenSavingsPct: true,
      costSavingsPct: true,
      savingsValid: true,
    },
  });

  const totalExecutions = runs.length;
  const totalTokensIn = runs.reduce((s, r) => s + r.optimizedTokensIn, 0);
  const totalTokensOut = runs.reduce((s, r) => s + r.optimizedTokensOut, 0);
  const totalTokensProcessed = totalTokensIn + totalTokensOut;
  const totalCostUsd = runs.reduce((s, r) => s + r.optimizedCostUsd, 0);

  const validSavingsRuns = runs.filter((r) => r.savingsValid && !r.degraded);
  const validSavingsCount = validSavingsRuns.length;

  const avgTokenSavingsPct =
    validSavingsCount > 0
      ? validSavingsRuns.reduce((s, r) => s + r.tokenSavingsPct, 0) /
        validSavingsCount
      : null;
  const avgCostSavingsPct =
    validSavingsCount > 0
      ? validSavingsRuns.reduce((s, r) => s + r.costSavingsPct, 0) /
        validSavingsCount
      : null;
  const avgQualityPreservation =
    validSavingsCount > 0
      ? validSavingsRuns.reduce((s, r) => s + r.qualityPreservation, 0) /
        validSavingsCount
      : null;
  const avgLatencyMs =
    totalExecutions > 0
      ? runs.reduce((s, r) => s + r.optimizedLatencyMs, 0) / totalExecutions
      : null;

  const tierDistribution: Record<string, number> = {};
  const modelDistribution: Record<string, number> = {};
  const intentDistribution: Record<string, number> = {};
  const complexityDistribution: Record<string, number> = {};

  for (const r of runs) {
    const tierKey =
      r.tierUsed === 0
        ? r.tier0Source === "cache"
          ? "Tier 0 · Cache"
          : "Tier 0 · Heuristic"
        : `Tier ${r.tierUsed}`;
    tierDistribution[tierKey] = (tierDistribution[tierKey] ?? 0) + 1;

    const modelKey = r.selectedModel || `tier-${r.tierUsed}`;
    modelDistribution[modelKey] = (modelDistribution[modelKey] ?? 0) + 1;

    intentDistribution[r.intentCategory] =
      (intentDistribution[r.intentCategory] ?? 0) + 1;

    const compKey = r.complexityLevel || "unclassified";
    complexityDistribution[compKey] =
      (complexityDistribution[compKey] ?? 0) + 1;
  }

  return NextResponse.json({
    conversation,
    analytics: {
      totalExecutions,
      totalTokensIn,
      totalTokensOut,
      totalTokensProcessed,
      totalCostUsd,
      validSavingsCount,
      avgTokenSavingsPct,
      avgCostSavingsPct,
      avgQualityPreservation,
      avgLatencyMs,
      tierDistribution,
      modelDistribution,
      intentDistribution,
      complexityDistribution,
      runsOverTime: runs.map((r) => ({
        id: r.id,
        createdAt: r.createdAt,
        tokensIn: r.optimizedTokensIn,
        tokensOut: r.optimizedTokensOut,
        latencyMs: r.optimizedLatencyMs,
        tierUsed: r.tierUsed,
        savingsValid: r.savingsValid,
        tokenSavingsPct: r.savingsValid && !r.degraded ? r.tokenSavingsPct : null,
        costSavingsPct: r.savingsValid && !r.degraded ? r.costSavingsPct : null,
        qualityPreservation:
          r.savingsValid && !r.degraded ? r.qualityPreservation : null,
      })),
    },
  });
}
