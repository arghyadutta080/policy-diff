DROP TABLE IF EXISTS "SmokeJob";

CREATE INDEX "ProcessingJob_documentId_workspaceId_createdAt_idx"
  ON "ProcessingJob"("documentId", "workspaceId", "createdAt");
