/**
 * GET /api/runs
 *
 * Returns paginated, filtered, sorted run history for the authenticated user.
 */

import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getAuthenticatedUser } from "@/lib/auth";

export async function GET(req: NextRequest) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const page = Math.max(1, parseInt(searchParams.get("page") ?? "1", 10) || 1);
    const limit = Math.min(
      100,
      Math.max(1, parseInt(searchParams.get("limit") ?? "20", 10) || 20)
    );
    const skip = (page - 1) * limit;

    const category = searchParams.get("category")?.trim() || undefined;
    const tierParam = searchParams.get("tier")?.trim();
    const complexity = searchParams.get("complexity")?.trim() || undefined;
    const q = searchParams.get("q")?.trim() || undefined;
    const from = searchParams.get("from")?.trim() || undefined;
    const to = searchParams.get("to")?.trim() || undefined;
    const sortBy = searchParams.get("sortBy")?.trim() || "createdAt";
    const sortOrder: Prisma.SortOrder =
      searchParams.get("sortOrder")?.trim() === "asc" ? "asc" : "desc";

    const where: Prisma.QueryRunWhereInput = {
      userId: user.id,
      ...(category ? { intentCategory: category } : {}),
      ...(tierParam !== undefined && tierParam !== "" && !Number.isNaN(Number(tierParam))
        ? { tierUsed: Number(tierParam) }
        : {}),
      ...(complexity ? { complexityLevel: complexity } : {}),
      ...(q ? { prompt: { contains: q, mode: "insensitive" } } : {}),
    };

    if (from || to) {
      const dateFilter: Prisma.DateTimeFilter = {};
      if (from) {
        const d = new Date(from);
        if (!Number.isNaN(d.getTime())) dateFilter.gte = d;
      }
      if (to) {
        const d = new Date(to);
        if (!Number.isNaN(d.getTime())) {
          d.setHours(23, 59, 59, 999);
          dateFilter.lte = d;
        }
      }
      if (dateFilter.gte || dateFilter.lte) {
        where.createdAt = dateFilter;
      }
    }

    const orderByMap: Record<string, Prisma.QueryRunOrderByWithRelationInput> = {
      createdAt: { createdAt: sortOrder },
      latency: { optimizedLatencyMs: sortOrder },
      tokens: { optimizedTokensOut: sortOrder },
      quality: { qualityPreservation: sortOrder },
      tokenSavings: { tokenSavingsPct: sortOrder },
      costSavings: { costSavingsPct: sortOrder },
    };
    const orderBy = orderByMap[sortBy] ?? { createdAt: "desc" };

    const [runs, total] = await Promise.all([
      prisma.queryRun.findMany({
        where,
        orderBy,
        skip,
        take: limit,
        select: {
          id: true,
          createdAt: true,
          conversationId: true,
          messageId: true,
          conversation: {
            select: {
              id: true,
              title: true,
            },
          },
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
        },
      }),
      prisma.queryRun.count({ where }),
    ]);

    // Aggregate stats strictly over valid, non-degraded runs with valid baselines for this user
    const [validStats, totalUserRuns] = await Promise.all([
      prisma.queryRun.aggregate({
        where: {
          userId: user.id,
          degraded: false,
          savingsValid: true,
        },
        _avg: {
          tokenSavingsPct: true,
          costSavingsPct: true,
          qualityPreservation: true,
        },
        _count: {
          id: true,
        },
      }),
      prisma.queryRun.count({
        where: { userId: user.id },
      }),
    ]);

    const categoryRows = await prisma.queryRun.findMany({
      where: { userId: user.id },
      select: { intentCategory: true },
      distinct: ["intentCategory"],
      orderBy: { intentCategory: "asc" },
    });
    const categories = categoryRows.map((r) => r.intentCategory);

    return NextResponse.json({
      runs,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
      aggregates: {
        totalRuns: totalUserRuns,
        validSavingsRuns: validStats._count.id,
        avgTokenSavingsPct:
          validStats._count.id > 0 ? validStats._avg.tokenSavingsPct : null,
        avgCostSavingsPct:
          validStats._count.id > 0 ? validStats._avg.costSavingsPct : null,
        avgQualityPreservation:
          validStats._count.id > 0 ? validStats._avg.qualityPreservation : null,
      },
      categories,
    });
  } catch (err) {
    console.error("[/api/runs]", err);
    return NextResponse.json(
      { error: "Failed to fetch run history" },
      { status: 500 }
    );
  }
}
