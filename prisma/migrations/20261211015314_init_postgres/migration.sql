-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "passwordHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Conversation" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Message" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "queryRunId" TEXT,
    "tierUsed" INTEGER,
    "tier0Source" TEXT,
    "intentCategory" TEXT,
    "complexityLevel" TEXT,
    "complexityScore" DOUBLE PRECISION,
    "selectedModel" TEXT,
    "routingReason" TEXT,
    "degraded" BOOLEAN,
    "tokensIn" INTEGER,
    "tokensOut" INTEGER,
    "costUsd" DOUBLE PRECISION,
    "latencyMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QueryRun" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT,
    "conversationId" TEXT,
    "messageId" TEXT,
    "prompt" TEXT NOT NULL,
    "naiveModel" TEXT,
    "naiveTokensIn" INTEGER NOT NULL,
    "naiveTokensOut" INTEGER NOT NULL,
    "naiveCostUsd" DOUBLE PRECISION NOT NULL,
    "naiveLatencyMs" INTEGER NOT NULL,
    "naiveAnswer" TEXT NOT NULL,
    "optimizedTokensIn" INTEGER NOT NULL,
    "optimizedTokensOut" INTEGER NOT NULL,
    "optimizedCostUsd" DOUBLE PRECISION NOT NULL,
    "optimizedLatencyMs" INTEGER NOT NULL,
    "optimizedAnswer" TEXT NOT NULL,
    "tierUsed" INTEGER NOT NULL,
    "tier0Source" TEXT,
    "intentCategory" TEXT NOT NULL,
    "complexityLevel" TEXT,
    "complexityScore" DOUBLE PRECISION,
    "selectedModel" TEXT,
    "requestedModel" TEXT,
    "confirmedModel" TEXT,
    "provider" TEXT,
    "effectiveBaseUrl" TEXT,
    "byokUsed" BOOLEAN NOT NULL DEFAULT false,
    "errorMessage" TEXT,
    "routingReason" TEXT,
    "wasDecomposed" BOOLEAN NOT NULL,
    "subtaskCount" INTEGER NOT NULL DEFAULT 1,
    "degraded" BOOLEAN NOT NULL DEFAULT false,
    "routingConfidence" DOUBLE PRECISION NOT NULL,
    "qualityPreservation" DOUBLE PRECISION NOT NULL,
    "savingsValid" BOOLEAN NOT NULL DEFAULT false,
    "savingsInvalidReason" TEXT,
    "tokenSavingsPct" DOUBLE PRECISION NOT NULL,
    "costSavingsPct" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "QueryRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "Conversation_userId_updatedAt_idx" ON "Conversation"("userId", "updatedAt");

-- CreateIndex
CREATE INDEX "Message_conversationId_createdAt_idx" ON "Message"("conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "Message_queryRunId_idx" ON "Message"("queryRunId");

-- CreateIndex
CREATE UNIQUE INDEX "QueryRun_messageId_key" ON "QueryRun"("messageId");

-- CreateIndex
CREATE INDEX "QueryRun_userId_createdAt_idx" ON "QueryRun"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "QueryRun_conversationId_createdAt_idx" ON "QueryRun"("conversationId", "createdAt");

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_queryRunId_fkey" FOREIGN KEY ("queryRunId") REFERENCES "QueryRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QueryRun" ADD CONSTRAINT "QueryRun_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QueryRun" ADD CONSTRAINT "QueryRun_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
