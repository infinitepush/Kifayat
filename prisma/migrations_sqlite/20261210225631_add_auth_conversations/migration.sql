-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "passwordHash" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Conversation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Conversation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Message" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "conversationId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "queryRunId" TEXT,
    "tierUsed" INTEGER,
    "tier0Source" TEXT,
    "intentCategory" TEXT,
    "complexityLevel" TEXT,
    "complexityScore" REAL,
    "selectedModel" TEXT,
    "routingReason" TEXT,
    "degraded" BOOLEAN,
    "tokensIn" INTEGER,
    "tokensOut" INTEGER,
    "costUsd" REAL,
    "latencyMs" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Message_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Message_queryRunId_fkey" FOREIGN KEY ("queryRunId") REFERENCES "QueryRun" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_QueryRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT,
    "conversationId" TEXT,
    "prompt" TEXT NOT NULL,
    "naiveTokensIn" INTEGER NOT NULL,
    "naiveTokensOut" INTEGER NOT NULL,
    "naiveCostUsd" REAL NOT NULL,
    "naiveLatencyMs" INTEGER NOT NULL,
    "naiveAnswer" TEXT NOT NULL,
    "optimizedTokensIn" INTEGER NOT NULL,
    "optimizedTokensOut" INTEGER NOT NULL,
    "optimizedCostUsd" REAL NOT NULL,
    "optimizedLatencyMs" INTEGER NOT NULL,
    "optimizedAnswer" TEXT NOT NULL,
    "tierUsed" INTEGER NOT NULL,
    "tier0Source" TEXT,
    "intentCategory" TEXT NOT NULL,
    "complexityLevel" TEXT,
    "complexityScore" REAL,
    "selectedModel" TEXT,
    "routingReason" TEXT,
    "wasDecomposed" BOOLEAN NOT NULL,
    "subtaskCount" INTEGER NOT NULL DEFAULT 1,
    "degraded" BOOLEAN NOT NULL DEFAULT false,
    "routingConfidence" REAL NOT NULL,
    "qualityPreservation" REAL NOT NULL,
    "tokenSavingsPct" REAL NOT NULL,
    "costSavingsPct" REAL NOT NULL,
    CONSTRAINT "QueryRun_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "QueryRun_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_QueryRun" ("costSavingsPct", "createdAt", "degraded", "id", "intentCategory", "naiveAnswer", "naiveCostUsd", "naiveLatencyMs", "naiveTokensIn", "naiveTokensOut", "optimizedAnswer", "optimizedCostUsd", "optimizedLatencyMs", "optimizedTokensIn", "optimizedTokensOut", "prompt", "qualityPreservation", "routingConfidence", "subtaskCount", "tierUsed", "tokenSavingsPct", "wasDecomposed") SELECT "costSavingsPct", "createdAt", "degraded", "id", "intentCategory", "naiveAnswer", "naiveCostUsd", "naiveLatencyMs", "naiveTokensIn", "naiveTokensOut", "optimizedAnswer", "optimizedCostUsd", "optimizedLatencyMs", "optimizedTokensIn", "optimizedTokensOut", "prompt", "qualityPreservation", "routingConfidence", "subtaskCount", "tierUsed", "tokenSavingsPct", "wasDecomposed" FROM "QueryRun";
DROP TABLE "QueryRun";
ALTER TABLE "new_QueryRun" RENAME TO "QueryRun";
CREATE INDEX "QueryRun_userId_createdAt_idx" ON "QueryRun"("userId", "createdAt");
CREATE INDEX "QueryRun_conversationId_createdAt_idx" ON "QueryRun"("conversationId", "createdAt");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "Conversation_userId_updatedAt_idx" ON "Conversation"("userId", "updatedAt");

-- CreateIndex
CREATE INDEX "Message_conversationId_createdAt_idx" ON "Message"("conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "Message_queryRunId_idx" ON "Message"("queryRunId");
