import { randomUUID } from "node:crypto";
import type { Database } from "@policydiff/database";
import {
  activeDocumentStatuses,
  type UploadAuthorization,
} from "@policydiff/contracts";
import type { Env } from "../../config/env.js";
import {
  sanitizePdfFilename,
  storageAdapter,
} from "../../infrastructure/storage.js";
import { HttpError } from "../../lib/http-error.js";
import type { AuthRepository } from "../auth/repository.js";
import { filesRepository, toSummary } from "./repository.js";
import { parserVersion } from "../../infrastructure/pdf/protocol.js";

const FINISHED_STATUSES = [
  "EXTRACTED",
  "NEEDS_REVIEW",
  "UNSUPPORTED_SCAN",
  "DUPLICATE",
];
const REEXTRACTABLE_STATUSES = [
  "EXTRACTED",
  "NEEDS_REVIEW",
  "UNSUPPORTED_SCAN",
];
const PRIVATE_STATES = ["UPLOAD_PENDING", "UPLOAD_FAILED", "DELETION_PENDING"];
const RETRYABLE_FAILURES = ["EXTRACTION_FAILED", "CANCELLED"];

const jobSelect = {
  kind: true,
  id: true,
  documentId: true,
  status: true,
  stage: true,
  attemptCount: true,
  completedUnits: true,
  totalUnits: true,
  errorCode: true,
  errorMessage: true,
  createdAt: true,
  startedAt: true,
  completedAt: true,
  cancellationRequestedAt: true,
} as const;

export function filesService(
  auth: AuthRepository,
  db: Database,
  env: Env,
  dispatch: () => void,
) {
  const repo = filesRepository(db);

  async function requireWorkspaceId(userId: string): Promise<string> {
    const result = await auth.workspace(userId);
    if (!result) {
      throw new HttpError(404, "WORKSPACE_NOT_FOUND", "Workspace unavailable.");
    }
    return result.id;
  }

  async function requireOwnedDocument(userId: string, id: string) {
    const row = await repo.find(id, await requireWorkspaceId(userId));
    if (!row) {
      throw new HttpError(404, "FILE_NOT_FOUND", "Document not found.");
    }
    return row;
  }

  async function privateStorage() {
    const storage = storageAdapter(env);
    await storage.assertPrivate();
    return storage;
  }

  async function publishedExtraction(userId: string, id: string) {
    const row = await requireOwnedDocument(userId, id);
    if (!FINISHED_STATUSES.includes(row.status)) {
      throw new HttpError(
        404,
        "EXTRACTION_UNAVAILABLE",
        "Extraction is not available.",
      );
    }

    const extraction = await db.documentExtraction.findFirst({
      where: {
        documentId: id,
        workspaceId: row.workspaceId,
        status: "PUBLISHED",
      },
      orderBy: [{ completedAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        pageCount: true,
        qualityWarnings: true,
        outline: true,
        parserVersion: true,
      },
    });
    if (!extraction) {
      throw new HttpError(
        404,
        "EXTRACTION_UNAVAILABLE",
        "Extraction is not available.",
      );
    }
    return extraction;
  }

  async function cancelActiveJobs(
    tx: Parameters<Parameters<Database["$transaction"]>[0]>[0],
    documentId: string,
    workspaceId: string,
  ) {
    const now = new Date();
    await tx.processingJob.updateMany({
      where: {
        documentId,
        workspaceId,
        status: { in: ["QUEUED", "RUNNING"] },
      },
      data: {
        status: "CANCELLED",
        stage: "CANCELLED",
        cancellationRequestedAt: now,
        completedAt: now,
        claim: null,
      },
    });
    await tx.policyIndexRun.updateMany({
      where: { documentId, workspaceId, status: { in: ["QUEUED", "RUNNING"] } },
      data: { status: "CANCELLED" },
    });
    // Remove incomplete draft pages from un-published generations immediately.
    await tx.documentPage.deleteMany({
      where: {
        extraction: {
          documentId,
          workspaceId,
          status: "DRAFT",
        },
      },
    });
  }

  async function enqueueExtraction(
    row: Awaited<ReturnType<typeof requireOwnedDocument>>,
    allowedStatuses: string[],
    finalize = false,
    preservePublished = false,
  ) {
    const job = await db.$transaction(async (tx) => {
      const now = new Date();
      const updated = await tx.sourceDocument.updateMany({
        where: {
          id: row.id,
          workspaceId: row.workspaceId,
          status: { in: allowedStatuses },
          ...(finalize
            ? { upload: { expiresAt: { gt: now }, finalizedAt: null } }
            : {}),
        },
        data: preservePublished
          ? { updatedAt: now }
          : { status: "QUEUED", pageCount: null },
      });

      if (!updated.count) {
        const existing = await tx.processingJob.findFirst({
          where: {
            documentId: row.id,
            workspaceId: row.workspaceId,
            kind: "EXTRACTION",
            extraction: { document: { status: { not: "DELETION_PENDING" } } },
          },
          orderBy: { createdAt: "desc" },
          select: jobSelect,
        });
        if (existing) return existing;

        throw new HttpError(
          409,
          "INVALID_STATE",
          "This document cannot be queued in its current state.",
        );
      }

      if (preservePublished) {
        const runningSemantic = await tx.processingJob.findFirst({
          where: {
            documentId: row.id,
            workspaceId: row.workspaceId,
            kind: "SEMANTIC",
            status: { in: ["QUEUED", "RUNNING"] },
          },
          select: { id: true },
        });
        if (runningSemantic) {
          throw new HttpError(
            409,
            "INVALID_STATE",
            "Finish or cancel active policy organization before re-extracting.",
          );
        }
        const activeExtraction = await tx.processingJob.findFirst({
          where: {
            documentId: row.id,
            workspaceId: row.workspaceId,
            kind: "EXTRACTION",
            status: { in: ["QUEUED", "RUNNING"] },
          },
          orderBy: { createdAt: "desc" },
          select: jobSelect,
        });
        if (activeExtraction) return activeExtraction;
      }

      if (finalize) {
        await tx.uploadSession.update({
          where: { documentId: row.id },
          data: { finalizedAt: now },
        });
      }

      const extraction = await tx.documentExtraction.create({
        data: {
          documentId: row.id,
          workspaceId: row.workspaceId,
          parserVersion,
        },
      });

      return tx.processingJob.create({
        data: {
          documentId: row.id,
          workspaceId: row.workspaceId,
          extractionId: extraction.id,
          maxAttempts: env.JOB_MAX_ATTEMPTS,
        },
        select: jobSelect,
      });
    });

    dispatch();
    return job;
  }

  return {
    async list(userId: string, offset: number) {
      const files = await repo.list(await requireWorkspaceId(userId), offset);
      return { files, maxFileBytes: env.PDF_MAX_FILE_BYTES };
    },

    async detail(userId: string, id: string) {
      const row = await requireOwnedDocument(userId, id);
      const job = await db.processingJob.findFirst({
        where: { documentId: row.id, workspaceId: row.workspaceId, kind: "EXTRACTION" },
        orderBy: { createdAt: "desc" },
        select: jobSelect,
      });
      return { file: toSummary(row), job };
    },

    async initiate(
      userId: string,
      input: { name: string; sizeBytes: number },
    ): Promise<UploadAuthorization> {
      if (input.sizeBytes > env.PDF_MAX_FILE_BYTES) {
        throw new HttpError(
          413,
          "PDF_TOO_LARGE",
          "This PDF exceeds the configured size limit.",
        );
      }

      const workspaceId = await requireWorkspaceId(userId);
      const storage = await privateStorage();
      const id = randomUUID();
      const objectKey = `${workspaceId}/${id}/original.pdf`;

      // Supabase issues two-hour signed upload tokens; keep cleanup record slightly beyond expiry.
      const cleanupAt = new Date(Date.now() + 125 * 60_000);
      await db.sourceDocument.create({
        data: {
          id,
          workspaceId,
          objectKey,
          originalName: sanitizePdfFilename(input.name),
          sizeBytes: input.sizeBytes,
          status: "UPLOAD_PENDING",
          upload: {
            create: { declaredSizeBytes: input.sizeBytes, expiresAt: cleanupAt },
          },
        },
      });

      try {
        const signed = await storage.signedUpload(workspaceId, objectKey);
        return {
          id,
          url: signed!.signedUrl,
          expiresAt: new Date(Date.now() + 120 * 60_000).toISOString(),
        };
      } catch (error) {
        await db.sourceDocument.delete({ where: { id } }).catch(() => {});
        throw error;
      }
    },

    async finalize(userId: string, id: string) {
      const row = await requireOwnedDocument(userId, id);
      if (row.upload?.finalizedAt && row.status !== "DELETION_PENDING") {
        return enqueueExtraction(row, [], false);
      }

      if (row.status === "UPLOAD_FAILED") {
        throw new HttpError(
          422,
          "UPLOAD_MISMATCH",
          "The uploaded file did not match the declared PDF size or type. Please upload it again.",
        );
      }

      if (
        row.status !== "UPLOAD_PENDING" ||
        !row.upload ||
        row.upload.expiresAt <= new Date()
      ) {
        throw new HttpError(
          409,
          "UPLOAD_EXPIRED",
          "This upload has expired or is unavailable. Choose the PDF again.",
        );
      }

      const storage = await privateStorage();
      const metadata = await storage.metadata(row.workspaceId, row.objectKey);
      if (!metadata) {
        throw new HttpError(
          409,
          "UPLOAD_INCOMPLETE",
          "The PDF has not reached storage yet.",
        );
      }

      const rawMeta = metadata as {
        size?: number;
        contentType?: string;
        metadata?: { size?: unknown; mimetype?: unknown };
      };
      const actualSize =
        typeof rawMeta.size === "number"
          ? rawMeta.size
          : Number(rawMeta.metadata?.size ?? NaN);
      const rawType =
        rawMeta.contentType ??
        (typeof rawMeta.metadata?.mimetype === "string"
          ? rawMeta.metadata.mimetype
          : "");
      const actualType = rawType.split(";")[0].trim().toLowerCase();

      if (
        actualSize !== row.upload.declaredSizeBytes ||
        actualSize > env.PDF_MAX_FILE_BYTES ||
        (actualType && actualType !== "application/pdf")
      ) {
        await db.sourceDocument.updateMany({
          where: { id, status: "UPLOAD_PENDING" },
          data: { status: "UPLOAD_FAILED" },
        });
        throw new HttpError(
          422,
          "UPLOAD_MISMATCH",
          "The stored file type or size does not match the upload.",
        );
      }

      return enqueueExtraction(row, ["UPLOAD_PENDING"], true);
    },

    async process(userId: string, id: string, retry: boolean) {
      return enqueueExtraction(
        await requireOwnedDocument(userId, id),
        retry ? RETRYABLE_FAILURES : ["UPLOADED"],
      );
    },

    async reextract(userId: string, id: string) {
      return enqueueExtraction(
        await requireOwnedDocument(userId, id),
        REEXTRACTABLE_STATUSES,
        false,
        true,
      );
    },

    async cancel(userId: string, id: string) {
      const row = await requireOwnedDocument(userId, id);
      await db.$transaction(async (tx) => {
        const initial = await tx.sourceDocument.updateMany({
          where: {
            id,
            workspaceId: row.workspaceId,
            status: { in: activeDocumentStatuses },
          },
          data: { status: "CANCELLED" },
        });
        if (initial.count) {
          await cancelActiveJobs(tx, id, row.workspaceId);
          return;
        }
        // Preserve already-published document status when cancelling an in-flight re-extraction.
        const published = await tx.sourceDocument.updateMany({
          where: {
            id,
            workspaceId: row.workspaceId,
            status: { in: REEXTRACTABLE_STATUSES },
          },
          data: { updatedAt: new Date() },
        });
        if (published.count) {
          const now = new Date();
          await tx.processingJob.updateMany({
            where: {
              documentId: id,
              workspaceId: row.workspaceId,
              kind: "EXTRACTION",
              status: { in: ["QUEUED", "RUNNING"] },
            },
            data: {
              status: "CANCELLED",
              stage: "CANCELLED",
              cancellationRequestedAt: now,
              completedAt: now,
              claim: null,
            },
          });
          await tx.documentPage.deleteMany({
            where: {
              extraction: {
                documentId: id,
                workspaceId: row.workspaceId,
                status: "DRAFT",
              },
            },
          });
        }
      });
      dispatch();
    },

    async remove(userId: string, id: string) {
      const row = await requireOwnedDocument(userId, id);
      await db.$transaction(async (tx) => {
        await tx.sourceDocument.updateMany({
          where: { id, workspaceId: row.workspaceId },
          data: { status: "DELETION_PENDING" },
        });
        await tx.sourceDocument.updateMany({
          where: {
            workspaceId: row.workspaceId,
            duplicateOfId: id,
            status: "DUPLICATE",
          },
          data: { duplicateOfId: null, status: "UPLOADED" },
        });
        await cancelActiveJobs(tx, id, row.workspaceId);
      });
      dispatch();
    },

    async readUrl(userId: string, id: string) {
      const row = await requireOwnedDocument(userId, id);
      if (PRIVATE_STATES.includes(row.status)) {
        throw new HttpError(404, "FILE_NOT_FOUND", "Document unavailable.");
      }

      const storage = await privateStorage();
      const signed = await storage.signedRead(row.workspaceId, row.objectKey);
      const current = await repo.find(id, row.workspaceId);
      if (!current || PRIVATE_STATES.includes(current.status)) {
        throw new HttpError(404, "FILE_NOT_FOUND", "Document unavailable.");
      }

      return {
        url: signed!.signedUrl,
        expiresIn: env.PDF_READ_URL_TTL_SECONDS,
      };
    },

    published: publishedExtraction,

    async page(userId: string, id: string, pageNumber: number, offset: number) {
      const extraction = await publishedExtraction(userId, id);
      const page = await db.documentPage.findUnique({
        where: {
          extractionId_pageNumber: { extractionId: extraction.id, pageNumber },
        },
        select: {
          pageNumber: true,
          width: true,
          height: true,
          rotation: true,
          warnings: true,
          blocks: { orderBy: { readingOrder: "asc" }, skip: offset, take: 16 },
        },
      });
      if (!page) {
        throw new HttpError(404, "PAGE_NOT_FOUND", "Page not found.");
      }

      return {
        ...page,
        blocks: page.blocks.slice(0, 15),
        nextOffset: page.blocks.length > 15 ? offset + 15 : null,
      };
    },

    async jobs(userId: string, offset: number) {
      const documentSelect = { originalName: true, createdAt: true, upload: { select: { finalizedAt: true } } } as const;
      const jobs = await db.processingJob.findMany({
        where: { workspaceId: await requireWorkspaceId(userId) },
        skip: offset,
        take: 25,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: {
          ...jobSelect,
          extraction: {
            select: { document: { select: documentSelect } },
          },
          policyIndexRun: {
            select: {
              extraction: { select: { document: { select: documentSelect } } },
            },
          },
        },
      });
      return jobs.flatMap(({ extraction, policyIndexRun, ...job }) => {
        const actual = extraction ?? policyIndexRun?.extraction;
        return actual ? [{ ...job, extraction: actual }] : [];
      });
    },

    async job(userId: string, id: string) {
      const job = await db.processingJob.findFirst({
        where: { id, workspaceId: await requireWorkspaceId(userId) },
        select: jobSelect,
      });
      if (!job) {
        throw new HttpError(404, "JOB_NOT_FOUND", "Processing job not found.");
      }
      return job;
    },
  };
}

export type FilesService = ReturnType<typeof filesService>;
