BEGIN;

-- AlterTable
ALTER TABLE "ProcessingJob" ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'EXTRACTION',
ADD COLUMN     "semanticRunId" UUID,
ALTER COLUMN "extractionId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "SegmentationRun" (
    "id" UUID NOT NULL,
    "extractionId" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "consentedAt" TIMESTAMP(3) NOT NULL,
    "consentVersion" TEXT NOT NULL,
    "correction" TEXT,
    "classifierModel" TEXT NOT NULL,
    "segmenterModel" TEXT NOT NULL,
    "promptVersion" TEXT NOT NULL,
    "unitVersion" TEXT NOT NULL,
    "settings" JSONB NOT NULL,
    "prepared" BOOLEAN NOT NULL DEFAULT false,
    "quality" JSONB NOT NULL DEFAULT '{}',
    "classification" JSONB,
    "decision" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SegmentationRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SemanticUnit" (
    "runId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "firstPage" INTEGER NOT NULL,
    "lastPage" INTEGER NOT NULL,
    "spans" JSONB NOT NULL,
    "warnings" JSONB NOT NULL,

    CONSTRAINT "SemanticUnit_pkey" PRIMARY KEY ("runId","workspaceId","ordinal")
);

-- CreateTable
CREATE TABLE "SemanticCheckpoint" (
    "runId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "phase" TEXT NOT NULL,
    "window" INTEGER NOT NULL,
    "result" JSONB,
    "calls" INTEGER NOT NULL DEFAULT 0,
    "repairs" INTEGER NOT NULL DEFAULT 0,
    "usage" JSONB,
    "model" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SemanticCheckpoint_pkey" PRIMARY KEY ("runId","workspaceId","phase","window")
);

-- CreateTable
CREATE TABLE "SegmentationRevision" (
    "id" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "content" JSONB NOT NULL,
    "approvedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SegmentationRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PolicyCollection" (
    "id" UUID NOT NULL,
    "revisionId" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PolicyCollection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PolicySection" (
    "id" UUID NOT NULL,
    "collectionId" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "canonicalTopic" TEXT NOT NULL,
    "description" TEXT NOT NULL,

    CONSTRAINT "PolicySection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SectionMembership" (
    "sectionId" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,

    CONSTRAINT "SectionMembership_pkey" PRIMARY KEY ("sectionId","ordinal")
);

-- CreateTable
CREATE TABLE "SectionDependency" (
    "sectionId" UUID NOT NULL,
    "targetSectionId" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "supportingOrdinals" INTEGER[],

    CONSTRAINT "SectionDependency_pkey" PRIMARY KEY ("sectionId","targetSectionId")
);

-- CreateTable
CREATE TABLE "PendingAmendment" (
    "id" UUID NOT NULL,
    "revisionId" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "details" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PendingAmendment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SegmentationRun_documentId_workspaceId_createdAt_idx" ON "SegmentationRun"("documentId", "workspaceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SegmentationRun_id_workspaceId_key" ON "SegmentationRun"("id", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "SegmentationRun_id_documentId_workspaceId_key" ON "SegmentationRun"("id", "documentId", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "SegmentationRevision_runId_key" ON "SegmentationRevision"("runId");

-- CreateIndex
CREATE UNIQUE INDEX "SegmentationRevision_runId_workspaceId_key" ON "SegmentationRevision"("runId", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "SegmentationRevision_id_runId_workspaceId_key" ON "SegmentationRevision"("id", "runId", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "PolicyCollection_revisionId_key" ON "PolicyCollection"("revisionId");

-- CreateIndex
CREATE INDEX "PolicyCollection_workspaceId_createdAt_idx" ON "PolicyCollection"("workspaceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PolicyCollection_revisionId_runId_workspaceId_key" ON "PolicyCollection"("revisionId", "runId", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "PolicyCollection_id_runId_workspaceId_key" ON "PolicyCollection"("id", "runId", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "PolicySection_id_runId_workspaceId_key" ON "PolicySection"("id", "runId", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "PolicySection_collectionId_position_key" ON "PolicySection"("collectionId", "position");

-- CreateIndex
CREATE INDEX "SectionMembership_runId_workspaceId_ordinal_idx" ON "SectionMembership"("runId", "workspaceId", "ordinal");

-- CreateIndex
CREATE INDEX "SectionDependency_targetSectionId_idx" ON "SectionDependency"("targetSectionId");

-- CreateIndex
CREATE UNIQUE INDEX "PendingAmendment_revisionId_key" ON "PendingAmendment"("revisionId");

-- CreateIndex
CREATE INDEX "PendingAmendment_workspaceId_createdAt_idx" ON "PendingAmendment"("workspaceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PendingAmendment_revisionId_runId_workspaceId_key" ON "PendingAmendment"("revisionId", "runId", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "ProcessingJob_semanticRunId_key" ON "ProcessingJob"("semanticRunId");

-- CreateIndex
CREATE UNIQUE INDEX "ProcessingJob_semanticRunId_documentId_workspaceId_key" ON "ProcessingJob"("semanticRunId", "documentId", "workspaceId");

-- AddForeignKey
ALTER TABLE "ProcessingJob" ADD CONSTRAINT "ProcessingJob_semanticRunId_documentId_workspaceId_fkey" FOREIGN KEY ("semanticRunId", "documentId", "workspaceId") REFERENCES "SegmentationRun"("id", "documentId", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SegmentationRun" ADD CONSTRAINT "SegmentationRun_extractionId_documentId_workspaceId_fkey" FOREIGN KEY ("extractionId", "documentId", "workspaceId") REFERENCES "DocumentExtraction"("id", "documentId", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SemanticUnit" ADD CONSTRAINT "SemanticUnit_runId_workspaceId_fkey" FOREIGN KEY ("runId", "workspaceId") REFERENCES "SegmentationRun"("id", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SemanticCheckpoint" ADD CONSTRAINT "SemanticCheckpoint_runId_workspaceId_fkey" FOREIGN KEY ("runId", "workspaceId") REFERENCES "SegmentationRun"("id", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SegmentationRevision" ADD CONSTRAINT "SegmentationRevision_runId_workspaceId_fkey" FOREIGN KEY ("runId", "workspaceId") REFERENCES "SegmentationRun"("id", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicyCollection" ADD CONSTRAINT "PolicyCollection_revisionId_runId_workspaceId_fkey" FOREIGN KEY ("revisionId", "runId", "workspaceId") REFERENCES "SegmentationRevision"("id", "runId", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicySection" ADD CONSTRAINT "PolicySection_collectionId_runId_workspaceId_fkey" FOREIGN KEY ("collectionId", "runId", "workspaceId") REFERENCES "PolicyCollection"("id", "runId", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SectionMembership" ADD CONSTRAINT "SectionMembership_sectionId_runId_workspaceId_fkey" FOREIGN KEY ("sectionId", "runId", "workspaceId") REFERENCES "PolicySection"("id", "runId", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SectionMembership" ADD CONSTRAINT "SectionMembership_runId_workspaceId_ordinal_fkey" FOREIGN KEY ("runId", "workspaceId", "ordinal") REFERENCES "SemanticUnit"("runId", "workspaceId", "ordinal") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SectionDependency" ADD CONSTRAINT "SectionDependency_sectionId_runId_workspaceId_fkey" FOREIGN KEY ("sectionId", "runId", "workspaceId") REFERENCES "PolicySection"("id", "runId", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SectionDependency" ADD CONSTRAINT "SectionDependency_targetSectionId_runId_workspaceId_fkey" FOREIGN KEY ("targetSectionId", "runId", "workspaceId") REFERENCES "PolicySection"("id", "runId", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PendingAmendment" ADD CONSTRAINT "PendingAmendment_revisionId_runId_workspaceId_fkey" FOREIGN KEY ("revisionId", "runId", "workspaceId") REFERENCES "SegmentationRevision"("id", "runId", "workspaceId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProcessingJob" ADD CONSTRAINT "ProcessingJob_kind_target_check" CHECK (
  ("kind" = 'EXTRACTION' AND "extractionId" IS NOT NULL AND "semanticRunId" IS NULL) OR
  ("kind" = 'SEMANTIC' AND "extractionId" IS NULL AND "semanticRunId" IS NOT NULL)
);
CREATE UNIQUE INDEX "SegmentationRun_one_current_per_document"
  ON "SegmentationRun" ("documentId", "workspaceId")
  WHERE "status" IN ('QUEUED', 'RUNNING', 'AWAITING_REVIEW', 'APPROVED', 'PENDING_AMENDMENT_MATCH', 'EXCLUDED');
CREATE UNIQUE INDEX "SectionMembership_one_primary_per_unit"
  ON "SectionMembership" ("runId", "workspaceId", "ordinal") WHERE "kind" = 'PRIMARY';
ALTER TABLE "SectionMembership" ADD CONSTRAINT "SectionMembership_kind_check" CHECK ("kind" IN ('PRIMARY', 'SHARED'));
ALTER TABLE "SectionDependency" ADD CONSTRAINT "SectionDependency_target_check" CHECK ("sectionId" <> "targetSectionId");
CREATE FUNCTION reject_approved_semantic_revision_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."approvedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'Approved policy revisions are immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "SegmentationRevision_immutable_after_approval"
  BEFORE UPDATE ON "SegmentationRevision"
  FOR EACH ROW EXECUTE FUNCTION reject_approved_semantic_revision_update();
ALTER TABLE "SegmentationRun" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SemanticUnit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SemanticCheckpoint" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SegmentationRevision" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PolicyCollection" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PolicySection" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SectionMembership" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SectionDependency" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PendingAmendment" ENABLE ROW LEVEL SECURITY;

COMMIT;
