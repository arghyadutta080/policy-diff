BEGIN;

-- AlterTable
ALTER TABLE "SourceDocument" ADD COLUMN     "duplicateOfId" UUID,
ADD COLUMN     "pageCount" INTEGER,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'UPLOADED',
ADD COLUMN     "updatedAt" TIMESTAMP(3),
ALTER COLUMN "sha256" DROP NOT NULL;

UPDATE "SourceDocument" SET "updatedAt" = "createdAt";
ALTER TABLE "SourceDocument" ALTER COLUMN "updatedAt" SET NOT NULL;

-- CreateTable
CREATE TABLE "UploadSession" (
    "documentId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "declaredSizeBytes" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finalizedAt" TIMESTAMP(3),

    CONSTRAINT "UploadSession_pkey" PRIMARY KEY ("documentId")
);

-- CreateTable
CREATE TABLE "DocumentExtraction" (
    "id" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "parserVersion" TEXT NOT NULL,
    "sourceSha256" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "qualityWarnings" JSONB NOT NULL DEFAULT '[]',
    "outline" JSONB NOT NULL DEFAULT '[]',
    "pageCount" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "DocumentExtraction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentPage" (
    "id" UUID NOT NULL,
    "extractionId" UUID NOT NULL,
    "pageNumber" INTEGER NOT NULL,
    "width" DOUBLE PRECISION NOT NULL,
    "height" DOUBLE PRECISION NOT NULL,
    "rotation" INTEGER NOT NULL,
    "crop" JSONB NOT NULL,
    "extractedText" TEXT NOT NULL,
    "warnings" JSONB NOT NULL,

    CONSTRAINT "DocumentPage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentTextBlock" (
    "id" UUID NOT NULL,
    "pageId" UUID NOT NULL,
    "readingOrder" INTEGER NOT NULL,
    "blockType" TEXT NOT NULL,
    "originalText" TEXT NOT NULL,
    "headingLevel" INTEGER,
    "items" JSONB NOT NULL,

    CONSTRAINT "DocumentTextBlock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProcessingJob" (
    "id" UUID NOT NULL,
    "extractionId" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "stage" TEXT NOT NULL DEFAULT 'QUEUE',
    "completedUnits" INTEGER NOT NULL DEFAULT 0,
    "totalUnits" INTEGER,
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL,
    "claim" UUID,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "cancellationRequestedAt" TIMESTAMP(3),

    CONSTRAINT "ProcessingJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "UploadSession_expiresAt_idx" ON "UploadSession"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "UploadSession_documentId_workspaceId_key" ON "UploadSession"("documentId", "workspaceId");

-- CreateIndex
CREATE INDEX "DocumentExtraction_documentId_status_idx" ON "DocumentExtraction"("documentId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentExtraction_id_documentId_workspaceId_key" ON "DocumentExtraction"("id", "documentId", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentPage_extractionId_pageNumber_key" ON "DocumentPage"("extractionId", "pageNumber");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentTextBlock_pageId_readingOrder_key" ON "DocumentTextBlock"("pageId", "readingOrder");

-- CreateIndex
CREATE UNIQUE INDEX "ProcessingJob_extractionId_key" ON "ProcessingJob"("extractionId");

-- CreateIndex
CREATE INDEX "ProcessingJob_workspaceId_createdAt_idx" ON "ProcessingJob"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "ProcessingJob_status_updatedAt_idx" ON "ProcessingJob"("status", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProcessingJob_extractionId_documentId_workspaceId_key" ON "ProcessingJob"("extractionId", "documentId", "workspaceId");

-- CreateIndex
CREATE INDEX "SourceDocument_workspaceId_sha256_status_idx" ON "SourceDocument"("workspaceId", "sha256", "status");

-- CreateIndex
CREATE INDEX "SourceDocument_status_updatedAt_idx" ON "SourceDocument"("status", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SourceDocument_id_workspaceId_key" ON "SourceDocument"("id", "workspaceId");

-- AddForeignKey
ALTER TABLE "UploadSession" ADD CONSTRAINT "UploadSession_documentId_workspaceId_fkey" FOREIGN KEY ("documentId", "workspaceId") REFERENCES "SourceDocument"("id", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentExtraction" ADD CONSTRAINT "DocumentExtraction_documentId_workspaceId_fkey" FOREIGN KEY ("documentId", "workspaceId") REFERENCES "SourceDocument"("id", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentPage" ADD CONSTRAINT "DocumentPage_extractionId_fkey" FOREIGN KEY ("extractionId") REFERENCES "DocumentExtraction"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentTextBlock" ADD CONSTRAINT "DocumentTextBlock_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "DocumentPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProcessingJob" ADD CONSTRAINT "ProcessingJob_extractionId_documentId_workspaceId_fkey" FOREIGN KEY ("extractionId", "documentId", "workspaceId") REFERENCES "DocumentExtraction"("id", "documentId", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "UploadSession" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DocumentExtraction" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DocumentPage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DocumentTextBlock" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProcessingJob" ENABLE ROW LEVEL SECURITY;

COMMIT;
