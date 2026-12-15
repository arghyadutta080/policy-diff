import { createHash, randomUUID } from "node:crypto";
import {
  activeDocumentStatuses,
  type OutlineItem,
} from "@policydiff/contracts";
import { Prisma, type Database } from "@policydiff/database";
import type { Env } from "../../config/env.js";
import { logger } from "../../infrastructure/logger.js";
import { storageAdapter } from "../../infrastructure/storage.js";
import { openParser, PdfFailure } from "../../infrastructure/pdf/parser.js";

export type ProcessingPayload = {
  jobId: string;
  workspaceId: string;
  documentId: string;
  extractionGenerationId: string;
};

const failureMessages: Record<string, string> = {
  PDF_SIZE: "The stored file is empty, too large, or has an unexpected size.",
  PDF_SIGNATURE:
    "The stored file does not have a valid PDF header and end marker.",
  PDF_PASSWORD_REQUIRED:
    "This PDF requires a password. Upload an unlocked copy.",
  PDF_RESTRICTED:
    "The PDF restricts text copying. Upload an unrestricted copy.",
  PDF_PAGE_LIMIT: "The PDF exceeds the configured page limit.",
  PDF_MALFORMED: "The PDF could not be read. Export a fresh PDF and upload it.",
  PDF_TIMEOUT: "The PDF exceeded the extraction time limit.",
  SOURCE_CHANGED: "The stored PDF no longer matches the original upload.",
  PROCESSING_INTERRUPTED:
    "Processing was interrupted. Retry when the service is available.",
};

class ClaimLost extends Error {}

async function download(url: string, limit: number, expectedSize: number) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(30_000),
    redirect: "error",
  });
  if (!response.ok || !response.body) {
    throw new Error("SOURCE_UNAVAILABLE");
  }
  if (
    expectedSize <= 0 ||
    expectedSize > limit ||
    Number(response.headers.get("content-length")) > limit
  ) {
    await response.body.cancel();
    throw new PdfFailure("PDF_SIZE");
  }

  const bytes = new Uint8Array(expectedSize);
  const reader = response.body.getReader();
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.length > bytes.length) {
        throw new PdfFailure("PDF_SIZE");
      }
      bytes.set(value, length);
      length += value.length;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }

  if (length !== expectedSize) {
    throw new PdfFailure("PDF_SIZE");
  }

  const text = new TextDecoder("latin1");
  if (
    text.decode(bytes.subarray(0, 5)) !== "%PDF-" ||
    !text.decode(bytes.subarray(-2048)).includes("%%EOF")
  ) {
    throw new PdfFailure("PDF_SIGNATURE");
  }
  return bytes;
}

export async function processDocument(
  db: Database,
  env: Env,
  payload: ProcessingPayload,
) {
  const {
    jobId: id,
    documentId,
    workspaceId,
    extractionGenerationId: extractionId,
  } = payload;
  const claim = randomUUID();

  const claimed = await db.$transaction(async (tx) => {
    const job = await tx.processingJob.findFirst({
      where: {
        id,
        workspaceId,
        documentId,
        extractionId,
        status: { in: ["QUEUED", "RUNNING"] },
      },
      include: { extraction: { include: { document: true } } },
    });
    if (!job?.extraction || job.kind !== "EXTRACTION") return null;

    if (job.attemptCount >= job.maxAttempts) {
      await tx.sourceDocument.updateMany({
        where: {
          id: documentId,
          workspaceId,
          status: { in: activeDocumentStatuses },
        },
        data: { status: "EXTRACTION_FAILED" },
      });
      await tx.processingJob.updateMany({
        where: { id, status: { in: ["QUEUED", "RUNNING"] } },
        data: {
          status: "FAILED",
          stage: "EXTRACTION_FAILED",
          claim: null,
          errorCode: "PROCESSING_INTERRUPTED",
          errorMessage: failureMessages.PROCESSING_INTERRUPTED,
          completedAt: new Date(),
        },
      });
      await tx.documentExtraction.updateMany({
        where: { id: extractionId, status: "DRAFT" },
        data: { status: "FAILED", completedAt: new Date() },
      });
      return null;
    }

    const isInitial = activeDocumentStatuses.includes(job.extraction.document.status);
    const reextractable = ["EXTRACTED", "NEEDS_REVIEW", "UNSUPPORTED_SCAN"].includes(
      job.extraction.document.status,
    );
    if (!isInitial && !reextractable) return null;

    const locked = await tx.sourceDocument.updateMany({
      where: {
        id: documentId,
        workspaceId,
        status: isInitial
          ? { in: activeDocumentStatuses }
          : { in: ["EXTRACTED", "NEEDS_REVIEW", "UNSUPPORTED_SCAN"] },
      },
      data: isInitial ? { status: "VALIDATING" } : { updatedAt: new Date() },
    });
    if (!locked.count) return null;

    const count = await tx.processingJob.updateMany({
      where: {
        id,
        status: { in: ["QUEUED", "RUNNING"] },
        attemptCount: job.attemptCount,
      },
      data: {
        claim,
        status: "RUNNING",
        stage: "VALIDATING",
        startedAt: job.startedAt ?? new Date(),
        attemptCount: { increment: 1 },
        completedUnits: 0,
        totalUnits: null,
        errorCode: null,
        errorMessage: null,
      },
    });
    if (!count.count) throw new ClaimLost();

    await tx.documentPage.deleteMany({ where: { extractionId } });
    return { ...job, isInitial, extraction: job.extraction };
  });

  if (!claimed) return;
  const { isInitial } = claimed;

  async function write<T>(
    status: string,
    action: (tx: Prisma.TransactionClient) => Promise<T>,
  ) {
    return db.$transaction(async (tx) => {
      const locked = await tx.sourceDocument.updateMany({
        where: {
          id: documentId,
          workspaceId,
          status: isInitial
            ? { in: activeDocumentStatuses }
            : { in: ["EXTRACTED", "NEEDS_REVIEW", "UNSUPPORTED_SCAN"] },
        },
        data: isInitial ? { status } : { updatedAt: new Date() },
      });
      const current = await tx.processingJob.findFirst({
        where: { id, claim, status: "RUNNING" },
        select: { id: true },
      });
      if (!locked.count || !current) throw new ClaimLost();
      return action(tx);
    });
  }

  const original = claimed.extraction.document;
  let parser: ReturnType<typeof openParser> | undefined;

  try {
    const storage = storageAdapter(env);
    await storage.assertPrivate();
    const signed = await storage.signedRead(workspaceId, original.objectKey);
    const bytes = await download(
      signed!.signedUrl,
      env.PDF_MAX_FILE_BYTES,
      original.sizeBytes,
    );
    const hash = createHash("sha256").update(bytes).digest("hex");
    if (original.sha256 && original.sha256 !== hash) {
      throw new PdfFailure("SOURCE_CHANGED");
    }

    parser = openParser(bytes, env);
    const pageCount = await parser.pageCount();

    const duplicateWhere = {
      workspaceId,
      sha256: hash,
      status: { in: ["EXTRACTED", "NEEDS_REVIEW"] },
      id: { not: documentId },
    };
    const prior = await db.sourceDocument.findFirst({
      where: duplicateWhere,
      select: { id: true },
    });

    const warnings = new Set<string>();
    const outline: OutlineItem[] = [];
    const marginCandidates = new Map<
      string,
      { type: string; pages: Set<number>; ids: string[] }
    >();
    let sparsePages = 0;

    if (!prior) {
      await write("EXTRACTING", (tx) =>
        tx.processingJob.update({
          where: { id },
          data: { stage: "EXTRACTING", totalUnits: pageCount },
        }),
      );

      for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
        const page = await parser.page(pageNumber);
        if (page.extractedText.trim().length < 20) sparsePages++;
        page.warnings.forEach((warning) => warnings.add(warning));

        await write("EXTRACTING", async (tx) => {
          const { blocks, ...data } = page;
          const row = await tx.documentPage.create({
            data: { ...data, extractionId },
          });
          const blockRows = blocks.map((block) => ({
            ...block,
            id: randomUUID(),
            pageId: row.id,
          }));
          if (blockRows.length > 0) {
            await tx.documentTextBlock.createMany({ data: blockRows });
          }

          for (const block of blockRows) {
            if (block.headingLevel && outline.length < 500) {
              outline.push({
                blockId: block.id,
                pageNumber,
                readingOrder: block.readingOrder,
                title: block.originalText.trim(),
                levelCandidate: block.headingLevel,
              });
            }
            if (
              block.blockType === "header_candidate" ||
              block.blockType === "footer_candidate"
            ) {
              const text = block.originalText
                .trim()
                .toLowerCase()
                .replace(/\d+/g, "#");
              if (!text || text.length > 160) continue;
              const key = block.blockType + text;
              const candidate = marginCandidates.get(key) ?? {
                type:
                  block.blockType === "header_candidate" ? "header" : "footer",
                pages: new Set<number>(),
                ids: [],
              };
              candidate.pages.add(pageNumber);
              candidate.ids.push(block.id);
              marginCandidates.set(key, candidate);
            }
          }

          await tx.processingJob.update({
            where: { id },
            data: { completedUnits: pageNumber },
          });
        });
      }
    }

    await write("FINALIZING", (tx) =>
      tx.processingJob.update({ where: { id }, data: { stage: "FINALIZING" } }),
    );

    await write("FINALIZING", async (tx) => {
      // Serialize publication by workspace and hash. Duplicate originals remain until user deletion.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${workspaceId + hash}, 0))`;
      const duplicate = await tx.sourceDocument.findFirst({
        where: duplicateWhere,
        select: { id: true },
      });
      if (prior && !duplicate) throw new Error("DUPLICATE_REFERENCE_CHANGED");

      const scan =
        sparsePages / pageCount >= 0.8 &&
        ![...warnings].some((w) => w.includes("safety limit"));
      const status = duplicate
        ? "DUPLICATE"
        : scan
          ? "UNSUPPORTED_SCAN"
          : warnings.size
            ? "NEEDS_REVIEW"
            : "EXTRACTED";

      if (scan) {
        warnings.add(
          "Most pages have little or no text. OCR is unavailable. Upload a text-based PDF.",
        );
      }

      if (duplicate) {
        await tx.documentPage.deleteMany({ where: { extractionId } });
      } else {
        for (const type of ["header", "footer"]) {
          const ids = [...marginCandidates.values()]
            .filter(
              (candidate) =>
                candidate.type === type &&
                candidate.pages.size >= Math.max(2, Math.ceil(pageCount / 2)),
            )
            .flatMap((candidate) => candidate.ids);
          for (let start = 0; start < ids.length; start += 2000) {
            await tx.documentTextBlock.updateMany({
              where: { id: { in: ids.slice(start, start + 2000) } },
              data: { blockType: type },
            });
          }
        }
      }

      const completedAt = new Date();
      if (!isInitial && !duplicate) {
        await tx.documentExtraction.updateMany({
          where: {
            documentId,
            workspaceId,
            id: { not: extractionId },
            status: "PUBLISHED",
          },
          data: { status: "ARCHIVED" },
        });
      }
      await tx.documentExtraction.update({
        where: { id: extractionId },
        data: {
          status: duplicate ? "DUPLICATE" : "PUBLISHED",
          sourceSha256: hash,
          pageCount,
          qualityWarnings: [...warnings],
          outline,
          completedAt,
        },
      });
      await tx.sourceDocument.update({
        where: { id: documentId },
        data: {
          status,
          sha256: hash,
          pageCount,
          duplicateOfId: duplicate?.id ?? null,
        },
      });
      await tx.processingJob.update({
        where: { id },
        data: { status: "COMPLETED", stage: status, completedAt, claim: null },
      });
    });
  } catch (error) {
    if (error instanceof ClaimLost) return;

    const code =
      error instanceof PdfFailure ? error.code : "PROCESSING_INTERRUPTED";
    const permanent = error instanceof PdfFailure;
    const terminal = permanent || claimed.attemptCount + 1 >= claimed.maxAttempts;
    const state = terminal
      ? permanent && code !== "PDF_TIMEOUT" && code !== "PROCESSING_INTERRUPTED"
        ? "VALIDATION_FAILED"
        : "EXTRACTION_FAILED"
      : "QUEUED";

    logger.warn(
      {
        jobId: id,
        documentId,
        code,
        terminal,
        attempt: claimed.attemptCount + 1,
      },
      "Document processing failure",
    );

    try {
      await write(state, async (tx) => {
        await tx.documentPage.deleteMany({ where: { extractionId } });
        await tx.processingJob.update({
          where: { id },
          data: {
            status: terminal ? "FAILED" : "QUEUED",
            stage: terminal ? state : "RETRY_WAIT",
            errorCode: code,
            errorMessage: failureMessages[code],
            claim: null,
            completedAt: terminal ? new Date() : null,
          },
        });
        if (terminal) {
          await tx.documentExtraction.update({
            where: { id: extractionId },
            data: { status: "FAILED", completedAt: new Date() },
          });
        }
      });
    } catch (writeError) {
      if (writeError instanceof ClaimLost) return;
      throw writeError;
    }

    if (!terminal) throw new Error(code, { cause: error });
  } finally {
    await parser?.close();
  }
}
