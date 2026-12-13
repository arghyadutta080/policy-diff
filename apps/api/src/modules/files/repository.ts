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
      return rows.map(toSummary);
    },
    find(id: string, workspaceId: string) {
      return db.sourceDocument.findUnique({
        where: { id_workspaceId: { id, workspaceId } },
        include: { upload: true },
      });
    },
  };
}
