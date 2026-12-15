BEGIN;

-- AlterTable
ALTER TABLE "PolicySection"
  ADD COLUMN "startPage" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "endPage" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "pageRanges" JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN "headings" JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE "PolicySection"
  ADD CONSTRAINT "PolicySection_page_bounds_check" CHECK ("startPage" >= 1 AND "endPage" >= "startPage");

COMMIT;
