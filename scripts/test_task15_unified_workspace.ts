/**
 * Deterministic Task 15 Tests — Unified Conversation, QueryRun Linkage, Analytics, All Runs & Legacy Import
 *
 * Run from E:\Kifayat:
 *   npx tsx scripts/test_task15_unified_workspace.ts
 */

import assert from "node:assert/strict";
import { NextRequest } from "next/server";

process.env.GROQ_API_KEY = process.env.GROQ_API_KEY || "test-dummy-groq-key";

import { prisma } from "../lib/db";
import { SESSION_COOKIE_NAME } from "../lib/auth";
import { POST as registerPost } from "../app/api/auth/register/route";
import { POST as conversationsPost } from "../app/api/conversations/route";
import {
  GET as conversationByIdGet,
  DELETE as conversationByIdDelete,
} from "../app/api/conversations/[id]/route";
import { POST as messagesPost } from "../app/api/conversations/[id]/messages/route";
import { GET as analyticsGet } from "../app/api/conversations/[id]/analytics/route";
import { POST as fromDemoPost } from "../app/api/conversations/from-demo/route";
import { GET as runsGet } from "../app/api/runs/route";
import { POST as runsImportPost } from "../app/api/runs/import/route";
import { GET as runsExportGet } from "../app/api/runs/export/route";

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    console.error(err);
    failed++;
  }
}

function makeReq(
  url: string,
  method: string,
  body?: unknown,
  cookieValue?: string
): NextRequest {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (cookieValue) headers["Cookie"] = `${SESSION_COOKIE_NAME}=${cookieValue}`;
  return new NextRequest(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

function extractCookie(res: Response): string {
  const sc = res.headers.get("set-cookie") ?? "";
  const m = sc.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
  return m?.[1] ?? "";
}

async function run() {
  console.log("=== Task 15: Unified Workspace, Analytics & All Runs Tests ===");
  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const emailA = `t15_a_${suffix}@example.com`;
  const emailB = `t15_b_${suffix}@example.com`;
  const pass = "Task15Pass123";

  let userAId = "";
  let userBId = "";
  let cookieA = "";
  let cookieB = "";
  let conv1Id = "";
  let conv2Id = "";

  try {
    await test("Setup User A and User B", async () => {
      const rA = await registerPost(
        makeReq("http://localhost:3001/api/auth/register", "POST", {
          email: emailA,
          password: pass,
          name: "User A",
        })
      );
      assert.equal(rA.status, 201);
      userAId = (await rA.json()).user.id;
      cookieA = extractCookie(rA);

      const rB = await registerPost(
        makeReq("http://localhost:3001/api/auth/register", "POST", {
          email: emailB,
          password: pass,
          name: "User B",
        })
      );
      assert.equal(rB.status, 201);
      userBId = (await rB.json()).user.id;
      cookieB = extractCookie(rB);
    });

    await test("Message and QueryRun are 1-to-1 linked and returned by GET /api/conversations/[id]", async () => {
      const cRes = await conversationsPost(
        makeReq("http://localhost:3001/api/conversations", "POST", {}, cookieA)
      );
      assert.equal(cRes.status, 201);
      conv1Id = (await cRes.json()).conversation.id;

      const mRes = await messagesPost(
        makeReq(
          `http://localhost:3001/api/conversations/${conv1Id}/messages`,
          "POST",
          { content: "What is 12 * 12?" },
          cookieA
        ),
        { params: Promise.resolve({ id: conv1Id }) }
      );
      assert.equal(mRes.status, 201);
      const mData = await mRes.json();
      assert.ok(mData.assistantMessage.queryRun);
      assert.equal(mData.assistantMessage.queryRun.id, mData.assistantMessage.queryRunId);
      assert.equal(mData.assistantMessage.queryRun.messageId, mData.assistantMessage.id);
      assert.equal(mData.assistantMessage.queryRun.savingsValid, false);
      assert.ok(mData.assistantMessage.content.includes("144"));

      const getConv = await conversationByIdGet(
        makeReq(`http://localhost:3001/api/conversations/${conv1Id}`, "GET", undefined, cookieA),
        { params: Promise.resolve({ id: conv1Id }) }
      );
      assert.equal(getConv.status, 200);
      const convData = await getConv.json();
      assert.equal(convData.conversation.messages.length, 2);
      assert.equal(
        convData.conversation.messages[1].queryRun.messageId,
        convData.conversation.messages[1].id
      );
    });

    await test("Conversation analytics are scoped to that conversation and respect savingsValid", async () => {
      const aRes = await analyticsGet(
        makeReq(
          `http://localhost:3001/api/conversations/${conv1Id}/analytics`,
          "GET",
          undefined,
          cookieA
        ),
        { params: Promise.resolve({ id: conv1Id }) }
      );
      assert.equal(aRes.status, 200);
      const aData = await aRes.json();
      assert.equal(aData.analytics.totalExecutions, 1);
      assert.equal(aData.analytics.validSavingsCount, 0);
      assert.equal(aData.analytics.avgTokenSavingsPct, null);
      assert.equal(aData.analytics.avgCostSavingsPct, null);
      assert.equal(aData.analytics.avgQualityPreservation, null);
      assert.equal(aData.analytics.tierDistribution["Tier 0 · Heuristic"], 1);

      // User B cannot view User A's conversation analytics
      const cross = await analyticsGet(
        makeReq(
          `http://localhost:3001/api/conversations/${conv1Id}/analytics`,
          "GET",
          undefined,
          cookieB
        ),
        { params: Promise.resolve({ id: conv1Id }) }
      );
      assert.equal(cross.status, 404);
    });

    await test("All Runs supports search, tier/intent filters, and links back to conversation + messageId", async () => {
      const runsRes = await runsGet(
        makeReq(
          "http://localhost:3001/api/runs?q=12%20*%2012&tier=0&category=math",
          "GET",
          undefined,
          cookieA
        )
      );
      assert.equal(runsRes.status, 200);
      const runsData = await runsRes.json();
      assert.equal(runsData.runs.length, 1);
      assert.equal(runsData.runs[0].conversationId, conv1Id);
      assert.ok(runsData.runs[0].messageId);
      assert.equal(runsData.runs[0].conversation.title, "What is 12 * 12?");

      // User B gets 0 runs and 0 exported runs
      const runsB = await runsGet(
        makeReq("http://localhost:3001/api/runs", "GET", undefined, cookieB)
      );
      assert.equal((await runsB.json()).runs.length, 0);

      const expB = await runsExportGet(
        makeReq("http://localhost:3001/api/runs/export?format=json", "GET", undefined, cookieB)
      );
      assert.equal((await expB.json()).length, 0);
    });

    await test("Explicit legacy localStorage import requires ownership confirmation and deduplicates", async () => {
      const unconfirmed = await runsImportPost(
        makeReq(
          "http://localhost:3001/api/runs/import",
          "POST",
          {
            confirmedOwnership: false,
            runs: [{ prompt: "2+2", optimizedAnswer: "4", tierUsed: 0, intentCategory: "math" }],
          },
          cookieA
        )
      );
      assert.equal(unconfirmed.status, 400);

      const legacyPayload = {
        confirmedOwnership: true,
        runs: [
          {
            createdAt: "2026-10-01T10:00:00.000Z",
            prompt: "Legacy prompt 1",
            naiveAnswer: "Baseline answer",
            naiveTokensIn: 50,
            naiveTokensOut: 50,
            naiveCostUsd: 0.001,
            naiveLatencyMs: 500,
            optimizedAnswer: "Optimized answer",
            optimizedTokensIn: 20,
            optimizedTokensOut: 20,
            optimizedCostUsd: 0.0002,
            optimizedLatencyMs: 120,
            tierUsed: 1,
            intentCategory: "general",
            qualityPreservation: 0.92,
            tokenSavingsPct: 60,
            costSavingsPct: 80,
          },
        ],
      };

      const imp1 = await runsImportPost(
        makeReq("http://localhost:3001/api/runs/import", "POST", legacyPayload, cookieA)
      );
      assert.equal(imp1.status, 200);
      assert.equal((await imp1.json()).imported, 1);

      // Re-importing the exact same legacy record skips duplicate
      const imp2 = await runsImportPost(
        makeReq("http://localhost:3001/api/runs/import", "POST", legacyPayload, cookieA)
      );
      assert.equal(imp2.status, 200);
      assert.equal((await imp2.json()).skipped, 1);
    });

    await test("Continue in Workspace from demo links existing QueryRun without duplicating it", async () => {
      const demoRun = await prisma.queryRun.create({
        data: {
          userId: userAId,
          prompt: "Demo prompt continuation",
          naiveModel: "openai/gpt-oss-120b",
          naiveTokensIn: 100,
          naiveTokensOut: 80,
          naiveCostUsd: 0.002,
          naiveLatencyMs: 900,
          naiveAnswer: "Naive demo answer",
          optimizedTokensIn: 40,
          optimizedTokensOut: 30,
          optimizedCostUsd: 0.0004,
          optimizedLatencyMs: 250,
          optimizedAnswer: "Optimized demo answer",
          tierUsed: 1,
          intentCategory: "general",
          wasDecomposed: false,
          routingConfidence: 0.9,
          qualityPreservation: 0.95,
          tokenSavingsPct: 61.1,
          costSavingsPct: 80.0,
          savingsValid: true,
        },
      });

      const contRes = await fromDemoPost(
        makeReq(
          "http://localhost:3001/api/conversations/from-demo",
          "POST",
          { runId: demoRun.id },
          cookieA
        )
      );
      assert.equal(contRes.status, 201);
      const contData = await contRes.json();
      conv2Id = contData.conversationId;

      const linkedRun = await prisma.queryRun.findUnique({ where: { id: demoRun.id } });
      assert.equal(linkedRun?.conversationId, conv2Id);
      assert.equal(linkedRun?.messageId, contData.messageId);

      // Verify no duplicate QueryRun was created for this prompt
      const countForPrompt = await prisma.queryRun.count({
        where: { userId: userAId, prompt: "Demo prompt continuation" },
      });
      assert.equal(countForPrompt, 1);
    });

    await test("Deleting a conversation cascades messages and preserves QueryRun as standalone", async () => {
      const delRes = await conversationByIdDelete(
        makeReq(`http://localhost:3001/api/conversations/${conv2Id}`, "DELETE", undefined, cookieA),
        { params: Promise.resolve({ id: conv2Id }) }
      );
      assert.equal(delRes.status, 200);

      const standaloneRun = await prisma.queryRun.findFirst({
        where: { userId: userAId, prompt: "Demo prompt continuation" },
      });
      assert.ok(standaloneRun);
      assert.equal(standaloneRun.conversationId, null);
    });
  } finally {
    if (userAId) await prisma.user.deleteMany({ where: { id: userAId } }).catch(() => {});
    if (userBId) await prisma.user.deleteMany({ where: { id: userBId } }).catch(() => {});
    await prisma.$disconnect();
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
