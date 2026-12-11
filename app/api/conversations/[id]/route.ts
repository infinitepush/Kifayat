import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getAuthenticatedUser, verifyCsrfOrigin } from "@/lib/auth";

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
    select: {
      id: true,
      title: true,
      createdAt: true,
      updatedAt: true,
      messages: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          role: true,
          content: true,
          queryRunId: true,
          tierUsed: true,
          tier0Source: true,
          intentCategory: true,
          complexityLevel: true,
          complexityScore: true,
          selectedModel: true,
          routingReason: true,
          degraded: true,
          tokensIn: true,
          tokensOut: true,
          costUsd: true,
          latencyMs: true,
          createdAt: true,
          queryRun: {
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
          },
        },
      },
    },
  });

  if (!conversation) {
    return NextResponse.json({ error: "Conversation not found." }, { status: 404 });
  }

  return NextResponse.json({ conversation });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }

  const user = await getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { title?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (typeof body.title !== "string" || !body.title.trim()) {
    return NextResponse.json(
      { error: "Conversation title must be a non-empty string." },
      { status: 400 }
    );
  }

  const { id } = await context.params;
  const existing = await prisma.conversation.findFirst({
    where: { id, userId: user.id },
    select: { id: true },
  });

  if (!existing) {
    return NextResponse.json({ error: "Conversation not found." }, { status: 404 });
  }

  const updated = await prisma.conversation.update({
    where: { id: existing.id },
    data: { title: body.title.trim().slice(0, 120) },
    select: {
      id: true,
      title: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  return NextResponse.json({ conversation: updated });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }

  const user = await getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const existing = await prisma.conversation.findFirst({
    where: { id, userId: user.id },
    select: { id: true },
  });

  if (!existing) {
    return NextResponse.json({ error: "Conversation not found." }, { status: 404 });
  }

  await prisma.conversation.delete({
    where: { id: existing.id },
  });

  return NextResponse.json({ ok: true, id: existing.id });
}
