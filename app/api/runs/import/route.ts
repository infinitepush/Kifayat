import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getAuthenticatedUser, verifyCsrfOrigin } from "@/lib/auth";

interface LegacyRunInput {
  createdAt?: unknown;
  prompt?: unknown;
  naiveTokensIn?: unknown;
  naiveTokensOut?: unknown;
  naiveCostUsd?: unknown;
  naiveLatencyMs?: unknown;
  naiveAnswer?: unknown;
  optimizedTokensIn?: unknown;
  optimizedTokensOut?: unknown;
  optimizedCostUsd?: unknown;
  optimizedLatencyMs?: unknown;
  optimizedAnswer?: unknown;
  tierUsed?: unknown;
  tier0Source?: unknown;
  selectedModel?: unknown;
  routingReason?: unknown;
  intentCategory?: unknown;
  wasDecomposed?: unknown;
  subtaskCount?: unknown;
  degraded?: unknown;
  routingConfidence?: unknown;
  qualityPreservation?: unknown;
  tokenSavingsPct?: unknown;
  costSavingsPct?: unknown;
  savingsValid?: unknown;
}

function num(v: unknown, fallback = 0): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

export async function POST(req: NextRequest) {
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }

  const user = await getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { runs?: unknown; confirmedOwnership?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (body.confirmedOwnership !== true) {
    return NextResponse.json(
      { error: "Explicit ownership confirmation is required to import local runs." },
      { status: 400 }
    );
  }

  if (!Array.isArray(body.runs) || body.runs.length === 0) {
    return NextResponse.json(
      { error: "No legacy runs provided for import." },
      { status: 400 }
    );
  }

  const bounded = (body.runs as LegacyRunInput[]).slice(0, 200);
  let imported = 0;
  let skipped = 0;

  for (const item of bounded) {
    if (typeof item?.prompt !== "string" || !item.prompt.trim()) {
      skipped++;
      continue;
    }

    const prompt = item.prompt.trim().slice(0, 16_000);
    const parsedDate =
      typeof item.createdAt === "string" ? new Date(item.createdAt) : new Date();
    const createdAt = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;

    // Prevent duplicate imports of the same legacy record
    const existing = await prisma.queryRun.findFirst({
      where: {
        userId: user.id,
        prompt,
        createdAt,
      },
      select: { id: true },
    });
    if (existing) {
      skipped++;
      continue;
    }

    const naiveAnswer = typeof item.naiveAnswer === "string" ? item.naiveAnswer : "";
    const optimizedAnswer =
      typeof item.optimizedAnswer === "string" ? item.optimizedAnswer : "";
    const degraded = Boolean(item.degraded);
    const hasBaseline = naiveAnswer.trim().length > 0;
    const savingsValid =
      typeof item.savingsValid === "boolean"
        ? item.savingsValid
        : !degraded && hasBaseline;

    await prisma.queryRun.create({
      data: {
        userId: user.id,
        conversationId: null,
        messageId: null,
        createdAt,
        prompt,
        naiveTokensIn: Math.max(0, Math.round(num(item.naiveTokensIn))),
        naiveTokensOut: Math.max(0, Math.round(num(item.naiveTokensOut))),
        naiveCostUsd: Math.max(0, num(item.naiveCostUsd)),
        naiveLatencyMs: Math.max(0, Math.round(num(item.naiveLatencyMs))),
        naiveAnswer,
        optimizedTokensIn: Math.max(0, Math.round(num(item.optimizedTokensIn))),
        optimizedTokensOut: Math.max(0, Math.round(num(item.optimizedTokensOut))),
        optimizedCostUsd: Math.max(0, num(item.optimizedCostUsd)),
        optimizedLatencyMs: Math.max(0, Math.round(num(item.optimizedLatencyMs))),
        optimizedAnswer,
        tierUsed: Math.min(3, Math.max(0, Math.round(num(item.tierUsed, 3)))),
        tier0Source: typeof item.tier0Source === "string" ? item.tier0Source : null,
        selectedModel:
          typeof item.selectedModel === "string" ? item.selectedModel : null,
        routingReason:
          typeof item.routingReason === "string"
            ? item.routingReason
            : "Imported from browser-local legacy history",
        intentCategory:
          typeof item.intentCategory === "string" && item.intentCategory
            ? item.intentCategory
            : "general",
        wasDecomposed: Boolean(item.wasDecomposed),
        subtaskCount: Math.max(1, Math.round(num(item.subtaskCount, 1))),
        degraded,
        routingConfidence: num(item.routingConfidence, 0),
        qualityPreservation: num(item.qualityPreservation, 0),
        tokenSavingsPct: num(item.tokenSavingsPct, 0),
        costSavingsPct: num(item.costSavingsPct, 0),
        savingsValid,
        savingsInvalidReason: savingsValid
          ? null
          : "Imported legacy run without valid baseline",
      },
    });
    imported++;
  }

  return NextResponse.json({ imported, skipped });
}
