/**
 * GET /api/runs/export
 *
 * Exports all run history as JSON or CSV.
 *
 * Query params:
 *   format=json  (default) | csv
 *   category=    (optional filter by intentCategory)
 *
 * Returns the full run dataset (no pagination limit) as a downloadable file.
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const format = searchParams.get("format") ?? "json";
    const category = searchParams.get("category") ?? undefined;

    const where = category ? { intentCategory: category } : {};

    const runs = await prisma.queryRun.findMany({
      where,
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        createdAt: true,
        prompt: true,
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
        intentCategory: true,
        wasDecomposed: true,
        subtaskCount: true,
        degraded: true,
        routingConfidence: true,
        qualityPreservation: true,
        tokenSavingsPct: true,
        costSavingsPct: true,
      },
    });

    if (format === "csv") {
      const headers = [
        "id",
        "createdAt",
        "prompt",
        "intentCategory",
        "tierUsed",
        "wasDecomposed",
        "subtaskCount",
        "degraded",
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
        "routingConfidence",
      ];

      const escapeCsv = (val: unknown): string => {
        const str = String(val ?? "");
        if (str.includes(",") || str.includes('"') || str.includes("\n")) {
          return `"${str.replace(/"/g, '""')}"`;
        }
        return str;
      };

      const rows = runs.map((run) =>
        headers
          .map((h) => escapeCsv(run[h as keyof typeof run]))
          .join(",")
      );

      const csv = [headers.join(","), ...rows].join("\n");

      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="kifayat-runs-${Date.now()}.csv"`,
        },
      });
    }

    // Default: JSON
    return new NextResponse(JSON.stringify(runs, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="kifayat-runs-${Date.now()}.json"`,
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
