CREATE TABLE "SourceDocument" (
  "id" UUID PRIMARY KEY,
  "workspaceId" UUID NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE,
  "objectKey" TEXT NOT NULL UNIQUE,
  "originalName" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL DEFAULT 'application/pdf',
  "sizeBytes" INTEGER NOT NULL CHECK ("sizeBytes" > 0),
  "sha256" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "SourceDocument_workspaceId_createdAt_idx"
  ON "SourceDocument"("workspaceId", "createdAt");

ALTER TABLE "SourceDocument" ENABLE ROW LEVEL SECURITY;
