/**
 * Idempotent SQLite Snapshot -> PostgreSQL Importer
 *
 * Usage:
 *   npx tsx scripts/import_sqlite_snapshot.ts <path-to-snapshot.json>
 *
 * Uses DATABASE_URL / DIRECT_URL from environment.
 * Never overwrites existing records (uses skipDuplicates / insert-if-absent).
 */

import fs from "node:fs";
import { PrismaClient } from "@prisma/client";

function toDate(val: unknown): Date {
  if (typeof val === "number") return new Date(val);
  if (typeof val === "string") return new Date(val);
  return new Date();
}

function toBool(val: unknown, fallback = false): boolean {
  if (typeof val === "boolean") return val;
  if (typeof val === "number") return val !== 0;
  return fallback;
}

async function main() {
  const snapPath = process.argv[2];
  if (!snapPath || !fs.existsSync(snapPath)) {
    console.error("Usage: npx tsx scripts/import_sqlite_snapshot.ts <snapshot.json>");
    process.exit(1);
  }

  const snap = JSON.parse(fs.readFileSync(snapPath, "utf8")) as {
    User: any[];
    Conversation: any[];
    QueryRun: any[];
    Message: any[];
  };

  const prisma = new PrismaClient();

  try {
    // 1. Users
    const userRes = await prisma.user.createMany({
      data: snap.User.map((u) => ({
        id: u.id,
        email: u.email,
        name: u.name ?? null,
        passwordHash: u.passwordHash,
        createdAt: toDate(u.createdAt),
        updatedAt: toDate(u.updatedAt),
      })),
      skipDuplicates: true,
    });

    // 2. Conversations
    const convRes = await prisma.conversation.createMany({
      data: snap.Conversation.map((c) => ({
        id: c.id,
        userId: c.userId,
        title: c.title,
        createdAt: toDate(c.createdAt),
        updatedAt: toDate(c.updatedAt),
      })),
      skipDuplicates: true,
    });

    // 3. QueryRuns (preserving userId=null / conversationId=null / messageId=null)
    const runRes = await prisma.queryRun.createMany({
      data: snap.QueryRun.map((r) => ({
        id: r.id,
        createdAt: toDate(r.createdAt),
        userId: r.userId ?? null,
        conversationId: r.conversationId ?? null,
        messageId: r.messageId ?? null,
        prompt: r.prompt,
        naiveModel: r.naiveModel ?? null,
        naiveTokensIn: Number(r.naiveTokensIn ?? 0),
        naiveTokensOut: Number(r.naiveTokensOut ?? 0),
        naiveCostUsd: Number(r.naiveCostUsd ?? 0),
        naiveLatencyMs: Number(r.naiveLatencyMs ?? 0),
        naiveAnswer: r.naiveAnswer ?? "",
        optimizedTokensIn: Number(r.optimizedTokensIn ?? 0),
        optimizedTokensOut: Number(r.optimizedTokensOut ?? 0),
        optimizedCostUsd: Number(r.optimizedCostUsd ?? 0),
        optimizedLatencyMs: Number(r.optimizedLatencyMs ?? 0),
        optimizedAnswer: r.optimizedAnswer ?? "",
        tierUsed: Number(r.tierUsed ?? 3),
        tier0Source: r.tier0Source ?? null,
        intentCategory: r.intentCategory ?? "general",
        complexityLevel: r.complexityLevel ?? null,
        complexityScore:
          r.complexityScore !== null && r.complexityScore !== undefined
            ? Number(r.complexityScore)
            : null,
        selectedModel: r.selectedModel ?? null,
        requestedModel: r.requestedModel ?? null,
        confirmedModel: r.confirmedModel ?? null,
        provider: r.provider ?? null,
        effectiveBaseUrl: r.effectiveBaseUrl ?? null,
        byokUsed: toBool(r.byokUsed, false),
        errorMessage: r.errorMessage ?? null,
        routingReason: r.routingReason ?? null,
        wasDecomposed: toBool(r.wasDecomposed, false),
        subtaskCount: Number(r.subtaskCount ?? 1),
        degraded: toBool(r.degraded, false),
        routingConfidence: Number(r.routingConfidence ?? 0),
        qualityPreservation: Number(r.qualityPreservation ?? 0),
        tokenSavingsPct: Number(r.tokenSavingsPct ?? 0),
        costSavingsPct: Number(r.costSavingsPct ?? 0),
        savingsValid: toBool(r.savingsValid, false),
        savingsInvalidReason: r.savingsInvalidReason ?? null,
      })),
      skipDuplicates: true,
    });

    // 4. Messages
    const msgRes = await prisma.message.createMany({
      data: snap.Message.map((m) => ({
        id: m.id,
        conversationId: m.conversationId,
        role: m.role,
        content: m.content,
        queryRunId: m.queryRunId ?? null,
        tierUsed: m.tierUsed !== null && m.tierUsed !== undefined ? Number(m.tierUsed) : null,
        tier0Source: m.tier0Source ?? null,
        intentCategory: m.intentCategory ?? null,
        complexityLevel: m.complexityLevel ?? null,
        complexityScore:
          m.complexityScore !== null && m.complexityScore !== undefined
            ? Number(m.complexityScore)
            : null,
        selectedModel: m.selectedModel ?? null,
        routingReason: m.routingReason ?? null,
        degraded:
          m.degraded !== null && m.degraded !== undefined
            ? toBool(m.degraded)
            : null,
        tokensIn: m.tokensIn !== null && m.tokensIn !== undefined ? Number(m.tokensIn) : null,
        tokensOut: m.tokensOut !== null && m.tokensOut !== undefined ? Number(m.tokensOut) : null,
        costUsd: m.costUsd !== null && m.costUsd !== undefined ? Number(m.costUsd) : null,
        latencyMs: m.latencyMs !== null && m.latencyMs !== undefined ? Number(m.latencyMs) : null,
        createdAt: toDate(m.createdAt),
      })),
      skipDuplicates: true,
    });

    const [users, conversations, queryRuns, messages, orphanRuns] = await Promise.all([
      prisma.user.count(),
      prisma.conversation.count(),
      prisma.queryRun.count(),
      prisma.message.count(),
      prisma.queryRun.count({ where: { userId: null } }),
    ]);

    console.log(
      JSON.stringify({
        inserted: {
          users: userRes.count,
          conversations: convRes.count,
          queryRuns: runRes.count,
          messages: msgRes.count,
        },
        totals: { users, conversations, queryRuns, messages, orphanRuns },
      })
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
