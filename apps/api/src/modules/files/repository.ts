import type { SourceDocumentSummary } from "@policydiff/contracts";
import type { Database } from "@policydiff/database";

export interface CreateSourceDocumentInput {
  workspaceId: string;
  objectKey: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
}

export interface StoredDocumentRecord extends SourceDocumentSummary {
  objectKey: string;
}

export interface FilesRepository {
  listByWorkspace(workspaceId: string): Promise<SourceDocumentSummary[]>;
  create(input: CreateSourceDocumentInput): Promise<SourceDocumentSummary>;
  findByIdInWorkspace(
    id: string,
    workspaceId: string,
  ): Promise<StoredDocumentRecord | null>;
  deleteByIdInWorkspace(id: string, workspaceId: string): Promise<boolean>;
}

function toSummary(row: {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: Date;
}): SourceDocumentSummary {
  return {
    id: row.id,
    name: row.originalName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    createdAt: row.createdAt.toISOString(),
  };
}

export function filesRepository(db: Database): FilesRepository {
  return {
    async listByWorkspace(workspaceId) {
      const rows = await db.sourceDocument.findMany({
        where: { workspaceId },
        orderBy: { createdAt: "desc" },
        take: 100,
        select: {
          id: true,
          originalName: true,
          mimeType: true,
          sizeBytes: true,
          createdAt: true,
        },
      });
      return rows.map(toSummary);
    },

    async create(input) {
      const row = await db.sourceDocument.create({
        data: input,
        select: {
          id: true,
          originalName: true,
          mimeType: true,
          sizeBytes: true,
          createdAt: true,
        },
      });
      return toSummary(row);
    },

    async findByIdInWorkspace(id, workspaceId) {
      const row = await db.sourceDocument.findFirst({
        where: { id, workspaceId },
        select: {
          id: true,
          objectKey: true,
          originalName: true,
          mimeType: true,
          sizeBytes: true,
          createdAt: true,
        },
      });
      if (!row) return null;
      return {
        ...toSummary(row),
        objectKey: row.objectKey,
      };
    },

    async deleteByIdInWorkspace(id, workspaceId) {
      const result = await db.sourceDocument.deleteMany({
        where: { id, workspaceId },
      });
      return result.count > 0;
    },
  };
}
