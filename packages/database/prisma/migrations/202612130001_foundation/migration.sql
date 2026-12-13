CREATE EXTENSION IF NOT EXISTS vector;
CREATE TABLE "User" ("id" UUID PRIMARY KEY, "googleSubject" TEXT NOT NULL UNIQUE, "email" TEXT NOT NULL, "name" TEXT NOT NULL, "avatarUrl" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL);
CREATE TABLE "Workspace" ("id" UUID PRIMARY KEY, "ownerUserId" UUID NOT NULL UNIQUE REFERENCES "User"("id") ON DELETE CASCADE, "name" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL);
CREATE TABLE "AuthSession" ("id" UUID PRIMARY KEY, "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE, "tokenId" UUID NOT NULL UNIQUE, "expiresAt" TIMESTAMP(3) NOT NULL, "revokedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX "AuthSession_userId_idx" ON "AuthSession"("userId");
CREATE INDEX "AuthSession_expiresAt_idx" ON "AuthSession"("expiresAt");
CREATE TABLE "SmokeJob" ("id" UUID PRIMARY KEY, "workspaceId" UUID REFERENCES "Workspace"("id") ON DELETE CASCADE, "jobType" TEXT NOT NULL DEFAULT 'infrastructure-smoke', "status" TEXT NOT NULL DEFAULT 'queued' CHECK ("status" IN ('queued','running','retrying','completed','failed')), "attemptCount" INTEGER NOT NULL DEFAULT 0, "result" INTEGER, "errorCode" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL, "completedAt" TIMESTAMP(3));
CREATE INDEX "SmokeJob_workspaceId_createdAt_idx" ON "SmokeJob"("workspaceId", "createdAt");
CREATE INDEX "SmokeJob_status_idx" ON "SmokeJob"("status");

-- Backend uses the owning database role. Browser/anon Data API roles have no policies.
ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Workspace" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AuthSession" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SmokeJob" ENABLE ROW LEVEL SECURITY;
