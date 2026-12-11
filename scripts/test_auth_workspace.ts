/**
 * Deterministic Authentication, Isolation & Workspace Persistence Tests (Task 14)
 *
 * Run with:
 *   $env:DATABASE_URL="file:./dev.db"; npx tsx scripts/test_auth_workspace.ts
 */

import assert from "node:assert/strict";
import { NextRequest } from "next/server";

// Allow deterministic Tier 0 pipeline tests without live Groq credentials
process.env.GROQ_API_KEY = process.env.GROQ_API_KEY || "test-dummy-groq-key";
import { prisma } from "../lib/db";
import {
  SESSION_COOKIE_NAME,
  hashPassword,
  verifyPassword,
  signSessionToken,
  verifySessionToken,
  normalizeEmail,
} from "../lib/auth";
import { boundConversationContext } from "../lib/engine/pipeline";
import { POST as registerPost } from "../app/api/auth/register/route";
import { POST as loginPost } from "../app/api/auth/login/route";
import { POST as logoutPost } from "../app/api/auth/logout/route";
import { GET as meGet } from "../app/api/auth/me/route";
import {
  GET as conversationsGet,
  POST as conversationsPost,
} from "../app/api/conversations/route";
import {
  GET as conversationByIdGet,
  PATCH as conversationByIdPatch,
  DELETE as conversationByIdDelete,
} from "../app/api/conversations/[id]/route";
import {
  GET as messagesGet,
  POST as messagesPost,
} from "../app/api/conversations/[id]/messages/route";
import { GET as runsGet } from "../app/api/runs/route";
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

function makeJsonReq(
  url: string,
  method: string,
  body?: unknown,
  cookieValue?: string
): NextRequest {
  const headers: Record<string, string> = {};
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (cookieValue) {
    headers["Cookie"] = `${SESSION_COOKIE_NAME}=${cookieValue}`;
  }
  return new NextRequest(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

function extractSessionCookie(res: Response): string | undefined {
  const setCookie = res.headers.get("set-cookie");
  if (!setCookie) return undefined;
  const match = setCookie.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
  return match?.[1];
}

async function run() {
  console.log("=== Task 14: Auth, Isolation & Workspace Persistence Tests ===");

  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const emailA = `UserA.${suffix}@Example.COM`;
  const emailB = `userb.${suffix}@example.com`;
  const passwordA = "StrongPass123";
  const passwordB = "AnotherPass456";

  let userAId = "";
  let userBId = "";
  let cookieA = "";
  let cookieB = "";
  let convAId = "";
  let orphanRunId = "";

  try {
    // ── 1. Crypto & Token Unit Tests ────────────────────────────────────────
    await test("Password hashing uses scrypt + salt and timing-safe verification", async () => {
      const h1 = await hashPassword(passwordA);
      const h2 = await hashPassword(passwordA);
      assert.ok(h1.startsWith("scrypt$"));
      assert.notEqual(h1, h2, "Salts must be unique per hash");
      assert.equal(await verifyPassword(passwordA, h1), true);
      assert.equal(await verifyPassword("WrongPassword1", h1), false);
    });

    await test("JWT sign & verify rejects tampered or expired tokens", () => {
      const token = signSessionToken({ id: "u_test", email: "a@b.com" }, 300);
      const claims = verifySessionToken(token);
      assert.deepEqual(claims, { sub: "u_test", email: "a@b.com" });

      const tampered = token.slice(0, -4) + "xxxx";
      assert.equal(verifySessionToken(tampered), null);

      const expired = signSessionToken({ id: "u_test", email: "a@b.com" }, -10);
      assert.equal(verifySessionToken(expired), null);
    });

    // ── 2. Auth API Tests ───────────────────────────────────────────────────
    await test("Register User A normalizes email, omits passwordHash, and sets HTTP-only cookie", async () => {
      const res = await registerPost(
        makeJsonReq("http://localhost:3000/api/auth/register", "POST", {
          email: `  ${emailA}  `,
          password: passwordA,
          name: "Alice",
        })
      );
      assert.equal(res.status, 201);
      const data = await res.json();
      assert.equal(data.user.email, normalizeEmail(emailA));
      assert.equal(data.user.name, "Alice");
      assert.equal("passwordHash" in data.user, false);
      userAId = data.user.id;

      const token = extractSessionCookie(res);
      assert.ok(token, "Expected session cookie on register");
      cookieA = token;
      const setCookieHeader = res.headers.get("set-cookie") ?? "";
      assert.ok(setCookieHeader.toLowerCase().includes("httponly"));
    });

    await test("Duplicate email registration returns 409", async () => {
      const res = await registerPost(
        makeJsonReq("http://localhost:3000/api/auth/register", "POST", {
          email: normalizeEmail(emailA),
          password: passwordA,
        })
      );
      assert.equal(res.status, 409);
    });

    await test("Weak password registration returns 400", async () => {
      const res = await registerPost(
        makeJsonReq("http://localhost:3000/api/auth/register", "POST", {
          email: `weak.${suffix}@example.com`,
          password: "short",
        })
      );
      assert.equal(res.status, 400);
    });

    await test("Login succeeds with valid password and fails with wrong password", async () => {
      const badRes = await loginPost(
        makeJsonReq("http://localhost:3000/api/auth/login", "POST", {
          email: normalizeEmail(emailA),
          password: "WrongPassword99",
        })
      );
      assert.equal(badRes.status, 401);

      const okRes = await loginPost(
        makeJsonReq("http://localhost:3000/api/auth/login", "POST", {
          email: emailA.toUpperCase(),
          password: passwordA,
        })
      );
      assert.equal(okRes.status, 200);
      const okData = await okRes.json();
      assert.equal(okData.user.id, userAId);
      assert.equal("passwordHash" in okData.user, false);
      cookieA = extractSessionCookie(okRes) ?? cookieA;
    });

    await test("GET /api/auth/me enforces authentication", async () => {
      const unauth = await meGet(
        makeJsonReq("http://localhost:3000/api/auth/me", "GET")
      );
      assert.equal(unauth.status, 401);

      const auth = await meGet(
        makeJsonReq("http://localhost:3000/api/auth/me", "GET", undefined, cookieA)
      );
      assert.equal(auth.status, 200);
      const data = await auth.json();
      assert.equal(data.user.id, userAId);
    });

    // ── 3. Conversation & Pipeline Persistence Tests ────────────────────────
    await test("Unauthenticated conversation access returns 401", async () => {
      const res = await conversationsGet(
        makeJsonReq("http://localhost:3000/api/conversations", "GET")
      );
      assert.equal(res.status, 401);
    });

    await test("User A creates conversation and sends deterministic Tier 0 arithmetic message", async () => {
      const createRes = await conversationsPost(
        makeJsonReq("http://localhost:3000/api/conversations", "POST", {}, cookieA)
      );
      assert.equal(createRes.status, 201);
      const created = await createRes.json();
      convAId = created.conversation.id;
      assert.equal(created.conversation.title, "New Chat");

      // Reject client-supplied assistant role
      const spoofRes = await messagesPost(
        makeJsonReq(
          `http://localhost:3000/api/conversations/${convAId}/messages`,
          "POST",
          { role: "assistant", content: "spoofed" },
          cookieA
        ),
        { params: Promise.resolve({ id: convAId }) }
      );
      assert.equal(spoofRes.status, 400);

      // Submit valid user arithmetic prompt (deterministic Tier 0, zero external LLM calls)
      const msgRes = await messagesPost(
        makeJsonReq(
          `http://localhost:3000/api/conversations/${convAId}/messages`,
          "POST",
          { content: "What is 15 * 4?" },
          cookieA
        ),
        { params: Promise.resolve({ id: convAId }) }
      );
      assert.equal(msgRes.status, 201);
      const msgData = await msgRes.json();
      assert.equal(msgData.userMessage.role, "user");
      assert.equal(msgData.assistantMessage.role, "assistant");
      assert.ok(msgData.assistantMessage.content.includes("60"));
      assert.equal(msgData.assistantMessage.tierUsed, 0);
      assert.equal(msgData.assistantMessage.tier0Source, "arithmetic");
      assert.equal(msgData.conversation.title, "What is 15 * 4?");

      // Verify persisted QueryRun ownership
      const runRecord = await prisma.queryRun.findUnique({
        where: { id: msgData.assistantMessage.queryRunId },
      });
      assert.ok(runRecord);
      assert.equal(runRecord.userId, userAId);
      assert.equal(runRecord.conversationId, convAId);
    });

    // ── 4. Multi-User Isolation (User B vs User A) ──────────────────────────
    await test("User B cannot list, read, rename, message, or delete User A's conversations or runs", async () => {
      // Create an orphan run (userId = null) to ensure orphan legacy runs are never leaked
      const orphan = await prisma.queryRun.create({
        data: {
          userId: null,
          prompt: "orphan secret prompt",
          naiveTokensIn: 10,
          naiveTokensOut: 10,
          naiveCostUsd: 0.001,
          naiveLatencyMs: 10,
          naiveAnswer: "orphan",
          optimizedTokensIn: 5,
          optimizedTokensOut: 5,
          optimizedCostUsd: 0.0005,
          optimizedLatencyMs: 5,
          optimizedAnswer: "orphan",
          tierUsed: 0,
          intentCategory: "general",
          wasDecomposed: false,
          routingConfidence: 1,
          qualityPreservation: 1,
          tokenSavingsPct: 50,
          costSavingsPct: 50,
        },
      });
      orphanRunId = orphan.id;

      const regB = await registerPost(
        makeJsonReq("http://localhost:3000/api/auth/register", "POST", {
          email: emailB,
          password: passwordB,
          name: "Bob",
        })
      );
      assert.equal(regB.status, 201);
      const regBData = await regB.json();
      userBId = regBData.user.id;
      cookieB = extractSessionCookie(regB) ?? "";

      // User B conversation list must be empty
      const listB = await conversationsGet(
        makeJsonReq("http://localhost:3000/api/conversations", "GET", undefined, cookieB)
      );
      assert.equal(listB.status, 200);
      const listBData = await listB.json();
      assert.equal(listBData.conversations.length, 0);

      // User B cannot GET User A's conversation
      const getA = await conversationByIdGet(
        makeJsonReq(`http://localhost:3000/api/conversations/${convAId}`, "GET", undefined, cookieB),
        { params: Promise.resolve({ id: convAId }) }
      );
      assert.equal(getA.status, 404);

      // User B cannot PATCH User A's conversation
      const patchA = await conversationByIdPatch(
        makeJsonReq(
          `http://localhost:3000/api/conversations/${convAId}`,
          "PATCH",
          { title: "Hacked" },
          cookieB
        ),
        { params: Promise.resolve({ id: convAId }) }
      );
      assert.equal(patchA.status, 404);

      // User B cannot POST messages to User A's conversation
      const postMsgA = await messagesPost(
        makeJsonReq(
          `http://localhost:3000/api/conversations/${convAId}/messages`,
          "POST",
          { content: "What is 1+1?" },
          cookieB
        ),
        { params: Promise.resolve({ id: convAId }) }
      );
      assert.equal(postMsgA.status, 404);

      // User B cannot DELETE User A's conversation
      const delA = await conversationByIdDelete(
        makeJsonReq(`http://localhost:3000/api/conversations/${convAId}`, "DELETE", undefined, cookieB),
        { params: Promise.resolve({ id: convAId }) }
      );
      assert.equal(delA.status, 404);

      // User B cannot see User A's or orphan QueryRuns in /api/runs or /api/runs/export
      const runsB = await runsGet(
        makeJsonReq("http://localhost:3000/api/runs", "GET", undefined, cookieB)
      );
      assert.equal(runsB.status, 200);
      const runsBData = await runsB.json();
      assert.equal(runsBData.runs.length, 0);

      const exportB = await runsExportGet(
        makeJsonReq("http://localhost:3000/api/runs/export?format=json", "GET", undefined, cookieB)
      );
      assert.equal(exportB.status, 200);
      const exportedB = await exportB.json();
      assert.equal(exportedB.length, 0);

      // User A sees ONLY User A's run (not orphan)
      const runsA = await runsGet(
        makeJsonReq("http://localhost:3000/api/runs", "GET", undefined, cookieA)
      );
      assert.equal(runsA.status, 200);
      const runsAData = await runsA.json();
      assert.equal(runsAData.runs.length, 1);
      assert.equal(runsAData.runs[0].prompt, "What is 15 * 4?");
    });

    // ── 5. Rename, Delete, Logout & Context Bounding ────────────────────────
    await test("User A can rename and delete own conversation, and logout clears cookie", async () => {
      const renameRes = await conversationByIdPatch(
        makeJsonReq(
          `http://localhost:3000/api/conversations/${convAId}`,
          "PATCH",
          { title: "Math Session" },
          cookieA
        ),
        { params: Promise.resolve({ id: convAId }) }
      );
      assert.equal(renameRes.status, 200);
      const renameData = await renameRes.json();
      assert.equal(renameData.conversation.title, "Math Session");

      const getMsgs = await messagesGet(
        makeJsonReq(
          `http://localhost:3000/api/conversations/${convAId}/messages`,
          "GET",
          undefined,
          cookieA
        ),
        { params: Promise.resolve({ id: convAId }) }
      );
      assert.equal(getMsgs.status, 200);
      const msgsData = await getMsgs.json();
      assert.equal(msgsData.messages.length, 2);

      const delRes = await conversationByIdDelete(
        makeJsonReq(
          `http://localhost:3000/api/conversations/${convAId}`,
          "DELETE",
          undefined,
          cookieA
        ),
        { params: Promise.resolve({ id: convAId }) }
      );
      assert.equal(delRes.status, 200);

      const afterDel = await conversationByIdGet(
        makeJsonReq(
          `http://localhost:3000/api/conversations/${convAId}`,
          "GET",
          undefined,
          cookieA
        ),
        { params: Promise.resolve({ id: convAId }) }
      );
      assert.equal(afterDel.status, 404);

      const outRes = await logoutPost(
        makeJsonReq("http://localhost:3000/api/auth/logout", "POST", undefined, cookieA)
      );
      assert.equal(outRes.status, 200);
      const setCookie = outRes.headers.get("set-cookie") ?? "";
      assert.ok(setCookie.includes("Max-Age=0") || setCookie.includes(`${SESSION_COOKIE_NAME}=;`));
    });

    await test("boundConversationContext bounds window size and character budget chronologically", () => {
      const longHistory = Array.from({ length: 12 }, (_, idx) => ({
        role: (idx % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
        content: `Turn ${idx}: ${"x".repeat(1500)}`,
      }));
      const bounded = boundConversationContext(longHistory);
      assert.ok(bounded.length <= 8);
      assert.ok(bounded.length >= 1);
      const totalChars = bounded.reduce((s, m) => s + m.content.length, 0);
      assert.ok(totalChars <= 6000);
      assert.ok(bounded[bounded.length - 1].content.startsWith("Turn 11:"));
    });
  } finally {
    // Cleanup test records so dev.db stays clean
    if (orphanRunId) {
      await prisma.queryRun.deleteMany({ where: { id: orphanRunId } }).catch(() => {});
    }
    if (userAId) {
      await prisma.user.deleteMany({ where: { id: userAId } }).catch(() => {});
    }
    if (userBId) {
      await prisma.user.deleteMany({ where: { id: userBId } }).catch(() => {});
    }
    await prisma.$disconnect();
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
