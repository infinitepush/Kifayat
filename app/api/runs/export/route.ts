/**
 * GET /api/runs/export
 *
 * Exports authenticated user's run history as JSON or CSV.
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
    const format = searchParams.get("format") ?? "json";
    const category = searchParams.get("category")?.trim() || undefined;
    const tierParam = searchParams.get("tier")?.trim();
    const complexity = searchParams.get("complexity")?.trim() || undefined;
    const q = searchParams.get("q")?.trim() || undefined;

    const where: Prisma.QueryRunWhereInput = {
      userId: user.id,
      ...(category ? { intentCategory: category } : {}),
      ...(tierParam !== undefined && tierParam !== "" && !Number.isNaN(Number(tierParam))
        ? { tierUsed: Number(tierParam) }
        : {}),
      ...(complexity ? { complexityLevel: complexity } : {}),
      ...(q ? { prompt: { contains: q, mode: "insensitive" } } : {}),
    };

    const runs = await prisma.queryRun.findMany({
      where,
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        createdAt: true,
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
    });

    if (format === "csv") {
      const headers = [
        "id",
        "createdAt",
        "conversationId",
        "messageId",
        "prompt",
        "intentCategory",
        "complexityLevel",
        "tierUsed",
        "selectedModel",
        "naiveTokensIn",
        "naiveTokensOut",
        "naiveCostUsd",
        "naiveLatencyMs",
        "optimizedTokensIn",
        "optimizedTokensOut",
        "optimizedCostUsd",
        "optimizedLatencyMs",
        "tokenSavingsPct",
        "costSavingsPct",
        "qualityPreservation",
        "savingsValid",
        "degraded",
      ];

      const escapeCsv = (val: unknown) => {
        const str = String(val ?? "");
        if (str.includes(",") || str.includes('"') || str.includes("\n")) {
          return `"${str.replace(/"/g, '""')}"`;
        }
        return str;
      };

      const rows = runs.map((r) =>
        headers
          .map((h) => escapeCsv(r[h as keyof typeof r]))
          .join(",")
      );

      const csvContent = [headers.join(","), ...rows].join("\n");

      return new NextResponse(csvContent, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="kifayat-runs-${new Date().toISOString().slice(0, 10)}.csv"`,
        },
      });
    }

    return new NextResponse(JSON.stringify(runs, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="kifayat-runs-${new Date().toISOString().slice(0, 10)}.json"`,
      },
    });
  } catch (err) {
    console.error("[/api/runs/export]", err);
    return NextResponse.json(
      { error: "Failed to export run history" },
      { status: 500 }
    );
  }
}
