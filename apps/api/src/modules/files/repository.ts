import type { SourceDocumentSummary } from "@policydiff/contracts";
import type { Database } from "@policydiff/database";

const summaryFields = {
  id: true,
  originalName: true,
  mimeType: true,
  sizeBytes: true,
  createdAt: true,
  status: true,
  pageCount: true,
  duplicateOfId: true,
} as const;

export function toSummary(row: {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: Date;
  status: string;
  pageCount: number | null;
  duplicateOfId: string | null;
}): SourceDocumentSummary {
  return {
    id: row.id,
    name: row.originalName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    createdAt: row.createdAt.toISOString(),
    status: row.status,
    pageCount: row.pageCount,
    duplicateOfId: row.duplicateOfId,
  };
}

export function filesRepository(db: Database) {
  return {
    async list(workspaceId: string, skip: number) {
      const rows = await db.sourceDocument.findMany({
        where: { workspaceId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip,
        take: 25,
        select: summaryFields,
      });
      if (!rows.length) return [];
      const docIds = rows.map((row) => row.id);
      const [runs, activeExtractions] = await Promise.all([
        db.segmentationRun.findMany({
          where: {
            documentId: { in: docIds },
            workspaceId,
            status: { not: "SUPERSEDED" },
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { documentId: true, status: true },
        }),
        db.processingJob.findMany({
          where: {
            documentId: { in: docIds },
            workspaceId,
            kind: "EXTRACTION",
            status: { in: ["QUEUED", "RUNNING"] },
          },
          select: { documentId: true },
        }),
      ]);
      const semanticByDoc = new Map<string, string>();
      for (const run of runs) {
        if (!semanticByDoc.has(run.documentId)) {
          semanticByDoc.set(run.documentId, run.status);
        }
      }
      const extractingDocs = new Set(activeExtractions.map((j) => j.documentId));
      return rows.map((row) => ({
        ...toSummary(row),
        semanticStatus: semanticByDoc.get(row.id) ?? null,
        reextracting:
          extractingDocs.has(row.id) &&
          ["EXTRACTED", "NEEDS_REVIEW", "UNSUPPORTED_SCAN"].includes(row.status),
      }));
    },
    find(id: string, workspaceId: string) {
      return db.sourceDocument.findUnique({
        where: { id_workspaceId: { id, workspaceId } },
        include: { upload: true },
      });
    },
  };
}
