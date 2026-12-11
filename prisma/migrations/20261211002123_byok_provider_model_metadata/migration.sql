-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_QueryRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT,
    "conversationId" TEXT,
    "messageId" TEXT,
    "prompt" TEXT NOT NULL,
    "naiveModel" TEXT,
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
    "routingConfidence" REAL NOT NULL,
    "qualityPreservation" REAL NOT NULL,
    "savingsValid" BOOLEAN NOT NULL DEFAULT false,
    "savingsInvalidReason" TEXT,
    "tokenSavingsPct" REAL NOT NULL,
    "costSavingsPct" REAL NOT NULL,
    CONSTRAINT "QueryRun_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "QueryRun_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_QueryRun" ("complexityLevel", "complexityScore", "conversationId", "costSavingsPct", "createdAt", "degraded", "id", "intentCategory", "messageId", "naiveAnswer", "naiveCostUsd", "naiveLatencyMs", "naiveModel", "naiveTokensIn", "naiveTokensOut", "optimizedAnswer", "optimizedCostUsd", "optimizedLatencyMs", "optimizedTokensIn", "optimizedTokensOut", "prompt", "qualityPreservation", "routingConfidence", "routingReason", "savingsInvalidReason", "savingsValid", "selectedModel", "subtaskCount", "tier0Source", "tierUsed", "tokenSavingsPct", "userId", "wasDecomposed") SELECT "complexityLevel", "complexityScore", "conversationId", "costSavingsPct", "createdAt", "degraded", "id", "intentCategory", "messageId", "naiveAnswer", "naiveCostUsd", "naiveLatencyMs", "naiveModel", "naiveTokensIn", "naiveTokensOut", "optimizedAnswer", "optimizedCostUsd", "optimizedLatencyMs", "optimizedTokensIn", "optimizedTokensOut", "prompt", "qualityPreservation", "routingConfidence", "routingReason", "savingsInvalidReason", "savingsValid", "selectedModel", "subtaskCount", "tier0Source", "tierUsed", "tokenSavingsPct", "userId", "wasDecomposed" FROM "QueryRun";
DROP TABLE "QueryRun";
ALTER TABLE "new_QueryRun" RENAME TO "QueryRun";
CREATE UNIQUE INDEX "QueryRun_messageId_key" ON "QueryRun"("messageId");
CREATE INDEX "QueryRun_userId_createdAt_idx" ON "QueryRun"("userId", "createdAt");
CREATE INDEX "QueryRun_conversationId_createdAt_idx" ON "QueryRun"("conversationId", "createdAt");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
