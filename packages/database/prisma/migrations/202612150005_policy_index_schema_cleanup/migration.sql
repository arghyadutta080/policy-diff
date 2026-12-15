BEGIN;

-- 1. Drop legacy immutability trigger before renaming revision table
DROP TRIGGER IF EXISTS "SegmentationRevision_immutable_after_approval" ON "SegmentationRevision";
DROP FUNCTION IF EXISTS reject_approved_semantic_revision_update();

-- 2. Drop legacy micro-unit & ordinal tables (zero longer needed under page-range indexing)
DROP TABLE IF EXISTS "SectionDependency" CASCADE;
DROP TABLE IF EXISTS "SectionMembership" CASCADE;
DROP TABLE IF EXISTS "SemanticUnit" CASCADE;

-- 3. Rename M3 domain tables cleanly
ALTER TABLE "SegmentationRun" RENAME TO "PolicyIndexRun";
ALTER TABLE "SemanticCheckpoint" RENAME TO "PolicyIndexCheckpoint";
ALTER TABLE "SegmentationRevision" RENAME TO "PolicyIndexRevision";
ALTER TABLE "PolicySection" RENAME TO "PolicyCategory";

-- 4. Rename primary key / check / foreign key constraints to match renamed tables
ALTER TABLE "PolicyIndexRun" RENAME CONSTRAINT "SegmentationRun_pkey" TO "PolicyIndexRun_pkey";
ALTER TABLE "PolicyIndexRun" RENAME CONSTRAINT "SegmentationRun_extractionId_documentId_workspaceId_fkey" TO "PolicyIndexRun_extractionId_documentId_workspaceId_fkey";

ALTER TABLE "PolicyIndexCheckpoint" RENAME CONSTRAINT "SemanticCheckpoint_pkey" TO "PolicyIndexCheckpoint_pkey";
ALTER TABLE "PolicyIndexCheckpoint" RENAME CONSTRAINT "SemanticCheckpoint_runId_workspaceId_fkey" TO "PolicyIndexCheckpoint_runId_workspaceId_fkey";

ALTER TABLE "PolicyIndexRevision" RENAME CONSTRAINT "SegmentationRevision_pkey" TO "PolicyIndexRevision_pkey";
ALTER TABLE "PolicyIndexRevision" RENAME CONSTRAINT "SegmentationRevision_runId_workspaceId_fkey" TO "PolicyIndexRevision_runId_workspaceId_fkey";

ALTER TABLE "PolicyCategory" RENAME CONSTRAINT "PolicySection_pkey" TO "PolicyCategory_pkey";
ALTER TABLE "PolicyCategory" RENAME CONSTRAINT "PolicySection_collectionId_runId_workspaceId_fkey" TO "PolicyCategory_collectionId_runId_workspaceId_fkey";
ALTER TABLE "PolicyCategory" RENAME CONSTRAINT "PolicySection_page_bounds_check" TO "PolicyCategory_page_bounds_check";

ALTER TABLE "ProcessingJob" RENAME CONSTRAINT "ProcessingJob_semanticRunId_documentId_workspaceId_fkey" TO "ProcessingJob_policyIndexRunId_documentId_workspaceId_fkey";

-- 5. Rename columns cleanly
ALTER TABLE "PolicyIndexRun" RENAME COLUMN "unitVersion" TO "indexVersion";
ALTER TABLE "ProcessingJob" RENAME COLUMN "semanticRunId" TO "policyIndexRunId";

-- 6. Rename indexes cleanly
DROP INDEX IF EXISTS "SegmentationRun_one_current_per_document";
ALTER INDEX "SegmentationRun_documentId_workspaceId_createdAt_idx" RENAME TO "PolicyIndexRun_documentId_workspaceId_createdAt_idx";
ALTER INDEX "SegmentationRun_id_workspaceId_key" RENAME TO "PolicyIndexRun_id_workspaceId_key";
ALTER INDEX "SegmentationRun_id_documentId_workspaceId_key" RENAME TO "PolicyIndexRun_id_documentId_workspaceId_key";

ALTER INDEX "SegmentationRevision_runId_key" RENAME TO "PolicyIndexRevision_runId_key";
ALTER INDEX "SegmentationRevision_runId_workspaceId_key" RENAME TO "PolicyIndexRevision_runId_workspaceId_key";
ALTER INDEX "SegmentationRevision_id_runId_workspaceId_key" RENAME TO "PolicyIndexRevision_id_runId_workspaceId_key";

ALTER INDEX "PolicySection_id_runId_workspaceId_key" RENAME TO "PolicyCategory_id_runId_workspaceId_key";
ALTER INDEX "PolicySection_collectionId_position_key" RENAME TO "PolicyCategory_collectionId_position_key";

ALTER INDEX "ProcessingJob_semanticRunId_key" RENAME TO "ProcessingJob_policyIndexRunId_key";
ALTER INDEX "ProcessingJob_semanticRunId_documentId_workspaceId_key" RENAME TO "ProcessingJob_policyIndexRunId_documentId_workspaceId_key";

CREATE UNIQUE INDEX "PolicyIndexRun_one_current_per_document"
  ON "PolicyIndexRun" ("documentId", "workspaceId")
  WHERE "status" IN ('QUEUED', 'RUNNING', 'AWAITING_REVIEW', 'APPROVED', 'PENDING_AMENDMENT_MATCH', 'EXCLUDED');

-- 7. Update ProcessingJob kind discriminator & CHECK constraint
ALTER TABLE "ProcessingJob" DROP CONSTRAINT "ProcessingJob_kind_target_check";
UPDATE "ProcessingJob" SET "kind" = 'POLICY_INDEX' WHERE "kind" = 'SEMANTIC';
UPDATE "ProcessingJob" SET "stage" = 'INDEX_FAILED' WHERE "stage" = 'SEMANTIC_FAILED';
ALTER TABLE "ProcessingJob" ADD CONSTRAINT "ProcessingJob_kind_target_check" CHECK (
  ("kind" = 'EXTRACTION' AND "extractionId" IS NOT NULL AND "policyIndexRunId" IS NULL) OR
  ("kind" = 'POLICY_INDEX' AND "extractionId" IS NULL AND "policyIndexRunId" IS NOT NULL)
);

-- 8. Recreate revision immutability trigger on PolicyIndexRevision
CREATE FUNCTION reject_approved_policy_index_revision_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."approvedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'Approved policy index revisions are immutable';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "PolicyIndexRevision_immutable_after_approval"
  BEFORE UPDATE ON "PolicyIndexRevision"
  FOR EACH ROW EXECUTE FUNCTION reject_approved_policy_index_revision_update();

COMMIT;
