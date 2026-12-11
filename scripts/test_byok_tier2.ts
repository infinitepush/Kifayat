/**
 * Task 16 — BYOK Model Selection & Tier 2 Provider Verification Tests
 *
 * Uses a local ephemeral HTTP OpenAI-compatible mock server (zero real keys)
 * to verify exact outbound model ID, Authorization header, Base URL,
 * forceTier2 routing, error sanitization, and QueryRun persistence.
 *
 * Run from E:\Kifayat:
 *   npx tsx scripts/test_byok_tier2.ts
 */

import assert from "node:assert/strict";
import http from "node:http";
import { NextRequest } from "next/server";

process.env.GROQ_API_KEY = process.env.GROQ_API_KEY || "test-dummy-groq-key";

import { prisma } from "../lib/db";
import { SESSION_COOKIE_NAME } from "../lib/auth";
import {
  BYOK_PRESETS,
  validateAndNormalizeByok,
  sanitizeProviderError,
} from "../lib/engine/byok";
import { runOptimizedPipeline } from "../lib/engine/pipeline";
import { POST as registerPost } from "../app/api/auth/register/route";
import { POST as conversationsPost } from "../app/api/conversations/route";
import { GET as conversationByIdGet } from "../app/api/conversations/[id]/route";
import { POST as messagesPost } from "../app/api/conversations/[id]/messages/route";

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
  cookieValue?: string,
  extraHeaders?: Record<string, string>
): NextRequest {
  const headers: Record<string, string> = { ...(extraHeaders ?? {}) };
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
  console.log("=== Task 16: BYOK Model Selection & Tier 2 Verification Tests ===");

  // Start ephemeral local OpenAI-compatible mock server
  let lastRequestAuth = "";
  let lastRequestUrl = "";
  let lastRequestBody: any = null;
  let mockBehavior: "success" | "unauthorized" | "model_not_found" = "success";

  const mockServer = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      lastRequestAuth = String(req.headers["authorization"] ?? "");
      lastRequestUrl = req.url ?? "";
      const raw = Buffer.concat(chunks).toString("utf8");
      try {
        lastRequestBody = JSON.parse(raw);
      } catch {
        lastRequestBody = raw;
      }

      if (mockBehavior === "unauthorized") {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "Invalid API key" } }));
        return;
      }
      if (mockBehavior === "model_not_found") {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: { message: "Model not found", code: "model_not_found" },
          })
        );
        return;
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          id: "chatcmpl-mock-1",
          object: "chat.completion",
          model: lastRequestBody?.model || "unknown",
          choices: [
            {
              index: 0,
              message: {
                role: "assistant",
                content:
                  "Here is a complete, clear explanation of how Tier 2 BYOK routing works with explicit model selection.",
              },
              finish_reason: "stop",
            },
          ],
          usage: {
            prompt_tokens: 42,
            completion_tokens: 18,
            total_tokens: 60,
          },
        })
      );
    });
  });

  await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
  const addr = mockServer.address() as { port: number };
  const mockBaseUrl = `http://127.0.0.1:${addr.port}/openai/v1`;

  let userId = "";
  let cookie = "";
  let convId = "";
  const fakeSecretKey = "gsk_test_fake_secret_never_persist_123456";

  try {
    // ── 1. Configuration & Validation Tests ─────────────────────────────────
    await test("Groq preset supplies expected Base URL and default model while allowing edits", () => {
      assert.equal(BYOK_PRESETS.groq.baseUrl, "https://api.groq.com/openai/v1");
      assert.equal(BYOK_PRESETS.groq.defaultModel, "openai/gpt-oss-120b");

      const valid = validateAndNormalizeByok({
        apiKey: fakeSecretKey,
        provider: "groq",
        baseUrl: "https://api.groq.com/openai/v1/",
        model: "openai/gpt-oss-120b",
      });
      assert.equal(valid.error, undefined);
      assert.equal(valid.byok?.provider, "groq");
      assert.equal(valid.byok?.baseUrl, "https://api.groq.com/openai/v1");
      assert.equal(valid.byok?.model, "openai/gpt-oss-120b");

      const customModel = validateAndNormalizeByok({
        apiKey: fakeSecretKey,
        provider: "custom",
        baseUrl: mockBaseUrl,
        model: "custom/my-fine-tuned-model",
      });
      assert.equal(customModel.error, undefined);
      assert.equal(customModel.byok?.provider, "custom");
      assert.equal(customModel.byok?.model, "custom/my-fine-tuned-model");
    });

    await test("Validation rejects empty API key, missing Model ID, and invalid Base URL", () => {
      const emptyKey = validateAndNormalizeByok({
        apiKey: "   ",
        provider: "groq",
        baseUrl: "https://api.groq.com/openai/v1",
        model: "openai/gpt-oss-120b",
      });
      assert.ok(emptyKey.error?.includes("API key"));

      const missingModel = validateAndNormalizeByok({
        apiKey: fakeSecretKey,
        provider: "groq",
        baseUrl: "https://api.groq.com/openai/v1",
        model: "",
      });
      assert.ok(missingModel.error?.includes("Model ID"));

      const badUrl = validateAndNormalizeByok({
        apiKey: fakeSecretKey,
        provider: "custom",
        baseUrl: "ftp://invalid-scheme.example.com",
        model: "openai/gpt-oss-120b",
      });
      assert.ok(badUrl.error?.includes("protocol"));

      const credUrl = validateAndNormalizeByok({
        apiKey: fakeSecretKey,
        provider: "custom",
        baseUrl: "https://user:pass@example.com/v1",
        model: "openai/gpt-oss-120b",
      });
      assert.ok(credUrl.error?.includes("credentials"));
    });

    await test("sanitizeProviderError strips secret tokens", () => {
      const scrubbed = sanitizeProviderError(
        new Error(`Request failed with Bearer ${fakeSecretKey} and sk-abcdefghijklmnop`)
      );
      assert.equal(scrubbed.includes(fakeSecretKey), false);
      assert.equal(scrubbed.includes("sk-abcdefghijklmnop"), false);
    });

    // ── 2. Outbound Provider Request & Force Tier 2 Routing Tests ───────────
    await test("Outbound Tier 2 HTTP request uses exact selected model, Base URL, and Authorization header", async () => {
      mockBehavior = "success";
      const out = await runOptimizedPipeline(
        "What is 2 + 2?",
        {
          apiKey: fakeSecretKey,
          baseUrl: mockBaseUrl,
          model: "openai/gpt-oss-120b",
          provider: "groq",
        },
        undefined,
        { forceTier2: true }
      );

      assert.equal(out.degraded, false);
      assert.equal(out.tierUsed, 2);
      assert.equal(out.byokUsed, true);
      assert.equal(out.provider, "groq");
      assert.equal(out.requestedModel, "openai/gpt-oss-120b");
      assert.equal(out.confirmedModel, "openai/gpt-oss-120b");
      assert.equal(out.selectedModel, "openai/gpt-oss-120b");
      assert.equal(out.effectiveBaseUrl, mockBaseUrl);
      assert.equal(lastRequestBody?.model, "openai/gpt-oss-120b");
      assert.equal(lastRequestAuth, `Bearer ${fakeSecretKey}`);
      assert.equal(lastRequestUrl, "/openai/v1/chat/completions");
    });

    await test("Normal no-BYOK Tier 0 arithmetic routing remains unchanged", async () => {
      const out = await runOptimizedPipeline("What is 9 * 9?");
      assert.equal(out.tierUsed, 0);
      assert.equal(out.tier0Source, "arithmetic");
      assert.equal(out.byokUsed, false);
      assert.ok(out.answer.includes("81"));
    });

    // ── 3. API Route Validation, Error Handling & Persistence Tests ─────────
    await test("Register user and create conversation for API persistence tests", async () => {
      const email = `t16_${Date.now()}@example.com`;
      const reg = await registerPost(
        makeReq("http://localhost:3001/api/auth/register", "POST", {
          email,
          password: "Task16Pass123",
          name: "Task 16 Tester",
        })
      );
      assert.equal(reg.status, 201);
      userId = (await reg.json()).user.id;
      cookie = extractCookie(reg);

      const conv = await conversationsPost(
        makeReq("http://localhost:3001/api/conversations", "POST", {}, cookie)
      );
      assert.equal(conv.status, 201);
      convId = (await conv.json()).conversation.id;
    });

    await test("POST /api/conversations/[id]/messages rejects missing BYOK model ID with 400", async () => {
      const res = await messagesPost(
        makeReq(
          `http://localhost:3001/api/conversations/${convId}/messages`,
          "POST",
          { content: "Hello", forceTier2: true },
          cookie,
          {
            "X-BYOK-Key": fakeSecretKey,
            "X-BYOK-Provider": "groq",
            "X-BYOK-BaseURL": mockBaseUrl,
            "X-BYOK-Model": "",
          }
        ),
        { params: Promise.resolve({ id: convId }) }
      );
      assert.equal(res.status, 400);
    });

    await test("Failed BYOK Tier 2 request returns 502 error and is NOT recorded as Tier 2 success", async () => {
      mockBehavior = "unauthorized";
      const res = await messagesPost(
        makeReq(
          `http://localhost:3001/api/conversations/${convId}/messages`,
          "POST",
          { content: "Test invalid key", forceTier2: true },
          cookie,
          {
            "X-BYOK-Key": fakeSecretKey,
            "X-BYOK-Provider": "groq",
            "X-BYOK-BaseURL": mockBaseUrl,
            "X-BYOK-Model": "openai/gpt-oss-120b",
          }
        ),
        { params: Promise.resolve({ id: convId }) }
      );
      assert.equal(res.status, 502);
      const data = await res.json();
      assert.ok(data.error.includes("401"));
      assert.equal(JSON.stringify(data).includes(fakeSecretKey), false);

      const runsAfterFailure = await prisma.queryRun.count({
        where: { userId, conversationId: convId, tierUsed: 2, degraded: false },
      });
      assert.equal(runsAfterFailure, 0);
    });

    await test("Successful BYOK Tier 2 message persists exact model/provider metadata and never persists API key", async () => {
      mockBehavior = "success";
      const res = await messagesPost(
        makeReq(
          `http://localhost:3001/api/conversations/${convId}/messages`,
          "POST",
          { content: "Explain BYOK routing", forceTier2: true },
          cookie,
          {
            "X-BYOK-Key": fakeSecretKey,
            "X-BYOK-Provider": "groq",
            "X-BYOK-BaseURL": mockBaseUrl,
            "X-BYOK-Model": "openai/gpt-oss-120b",
          }
        ),
        { params: Promise.resolve({ id: convId }) }
      );
      assert.equal(res.status, 201);
      const data = await res.json();
      const run = data.assistantMessage.queryRun;
      assert.equal(run.tierUsed, 2);
      assert.equal(run.provider, "groq");
      assert.equal(run.requestedModel, "openai/gpt-oss-120b");
      assert.equal(run.confirmedModel, "openai/gpt-oss-120b");
      assert.equal(run.selectedModel, "openai/gpt-oss-120b");
      assert.equal(run.effectiveBaseUrl, mockBaseUrl);
      assert.equal(run.byokUsed, true);
      assert.equal(JSON.stringify(run).includes(fakeSecretKey), false);

      // Verify GET /api/conversations/[id] exposes the same metadata to Run Inspector
      const convGet = await conversationByIdGet(
        makeReq(`http://localhost:3001/api/conversations/${convId}`, "GET", undefined, cookie),
        { params: Promise.resolve({ id: convId }) }
      );
      assert.equal(convGet.status, 200);
      const convData = await convGet.json();
      const assistantMsg = convData.conversation.messages.find(
        (m: any) => m.role === "assistant"
      );
      assert.equal(assistantMsg.queryRun.provider, "groq");
      assert.equal(assistantMsg.queryRun.selectedModel, "openai/gpt-oss-120b");
      assert.equal(assistantMsg.queryRun.byokUsed, true);
    });
  } finally {
    if (userId) await prisma.user.deleteMany({ where: { id: userId } }).catch(() => {});
    await prisma.$disconnect();
    await new Promise<void>((resolve) => mockServer.close(() => resolve()));
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
