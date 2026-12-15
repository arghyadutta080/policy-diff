import { randomUUID } from "node:crypto";
import { Prisma, type Database } from "@policydiff/database";
import { consentVersion, documentTypeSchema } from "@policydiff/contracts";
import type { Env } from "../../config/env.js";
import { logger } from "../../infrastructure/logger.js";
import { loadDocumentDigest } from "./digest.js";
import { createCheckpointRunner, runIndexingWorkflow } from "./chain.js";
import {
  promptVersion,
  SemanticFailure,
  settingsSchema,
  unitVersion,
} from "./model.js";

export const semanticSourceStatuses = ["EXTRACTED", "NEEDS_REVIEW"];
export type SemanticPayload = {
  jobId: string;
  workspaceId: string;
  documentId: string;
  runId: string;
};
export class StaleSemanticClaim extends Error {}

export async function lockSemanticSource(
  tx: Prisma.TransactionClient,
  documentId: string,
  workspaceId: string,
) {
  const locked = await tx.sourceDocument.updateMany({
    where: {
      id: documentId,
      workspaceId,
      status: { in: semanticSourceStatuses },
    },
    data: { updatedAt: new Date() },
  });
  return locked.count === 1;
}

const messages: Record<string, string> = {
  SEMANTIC_INPUT_LIMIT:
    "This document's structural index exceeds the configured model input limit.",
  SEMANTIC_NO_TEXT:
    "The published extraction has no readable text to index.",
  SEMANTIC_INVALID_OUTPUT:
    "Gemini did not return a valid page-indexed proposal within the repair budget.",
  SEMANTIC_PROVIDER_UNAVAILABLE:
    "The model service was unavailable within the job retry budget.",
  SEMANTIC_MODEL_UNAVAILABLE:
    "The configured Gemini model or credentials could not be used.",
  SEMANTIC_RETRY_LIMIT: "This processing run exhausted its retry budget.",
  SEMANTIC_VERSION_CHANGED:
    "The indexing configuration changed. Start a new run.",
  SEMANTIC_INTERRUPTED: "Policy indexing was interrupted. Retry the document.",
};

async function claimSemanticRun(
  db: Database,
  payload: SemanticPayload,
  claim: string,
) {
  const { jobId, workspaceId, documentId, runId } = payload;
  return db.$transaction(async (tx) => {
    if (!(await lockSemanticSource(tx, documentId, workspaceId))) return null;
    const row = await tx.segmentationRun.findFirst({
      where: {
        id: runId,
        workspaceId,
        documentId,
        status: { in: ["QUEUED", "RUNNING"] },
        consentVersion,
        extraction: { status: "PUBLISHED" },
      },
      include: {
        job: true,
        extraction: {
          select: { document: { select: { originalName: true } } },
        },
      },
    });
    if (
      !row?.job ||
      row.job.id !== jobId ||
      row.job.kind !== "SEMANTIC" ||
      !["QUEUED", "RUNNING"].includes(row.job.status)
    )
      return null;

    if (row.job.attemptCount >= row.job.maxAttempts) {
      await tx.segmentationRun.update({
        where: { id: runId },
        data: { status: "FAILED" },
      });
      await tx.processingJob.update({
        where: { id: jobId },
        data: {
          status: "FAILED",
          stage: "SEMANTIC_FAILED",
          claim: null,
          completedAt: new Date(),
          errorCode: "SEMANTIC_RETRY_LIMIT",
          errorMessage: messages.SEMANTIC_RETRY_LIMIT,
        },
      });
      return null;
    }

    await tx.segmentationRun.update({
      where: { id: runId },
      data: { status: "RUNNING" },
    });
    await tx.processingJob.update({
      where: { id: jobId },
      data: {
        claim,
        status: "RUNNING",
        stage: row.prepared ? "CLASSIFYING_DOCUMENT" : "PREPARING_INPUT",
        completedUnits: 0,
        startedAt: row.job.startedAt ?? new Date(),
        attemptCount: { increment: 1 },
        errorCode: null,
        errorMessage: null,
      },
    });
    return {
      ...row,
      job: row.job,
      fileName: row.extraction.document.originalName,
    };
  });
}

export async function processSemantic(
  db: Database,
  env: Env,
  payload: SemanticPayload,
) {
  const { jobId, workspaceId, documentId, runId } = payload;
  const claim = randomUUID();
  const run = await claimSemanticRun(db, payload, claim);
  if (!run) return;

  const stop = new AbortController();
  async function assertActive() {
    const active = await db.processingJob.findFirst({
      where: {
        id: jobId,
        claim,
        status: "RUNNING",
        semanticRun: {
          status: "RUNNING",
          extraction: {
            status: "PUBLISHED",
            document: { status: { in: semanticSourceStatuses } },
          },
        },
      },
      select: { id: true },
    });
    if (!active) {
      stop.abort();
      throw new StaleSemanticClaim();
    }
  }

  let checking = false;
  const watcher = setInterval(() => {
    if (checking) return;
    checking = true;
    void assertActive()
      .catch(() => {})
      .finally(() => {
        checking = false;
      });
  }, 3000);
  watcher.unref();

  async function write<T>(
    operation: (tx: Prisma.TransactionClient) => Promise<T>,
  ) {
    return db.$transaction(async (tx) => {
      if (!(await lockSemanticSource(tx, documentId, workspaceId)))
        throw new StaleSemanticClaim();
      const owned = await tx.processingJob.findFirst({
        where: { id: jobId, claim, status: "RUNNING" },
        select: { id: true },
      });
      if (!owned) throw new StaleSemanticClaim();
      return operation(tx);
    });
  }

  const stage = (
    name: string,
    completedUnits: number,
    totalUnits: number | null = null,
  ) =>
    write((tx) =>
      tx.processingJob.update({
        where: { id: jobId },
        data: { stage: name, completedUnits, totalUnits },
      }),
    );

  try {
    if (!env.GEMINI_API_KEY)
      throw new SemanticFailure("SEMANTIC_MODEL_UNAVAILABLE");
    if (run.promptVersion !== promptVersion || run.unitVersion !== unitVersion)
      throw new SemanticFailure("SEMANTIC_VERSION_CHANGED");

    const settings = settingsSchema.parse(run.settings);
    const digest = await loadDocumentDigest(db, run.extractionId, assertActive).catch(
      (err) => {
        if (err instanceof Error && err.message === "SEMANTIC_NO_TEXT") {
          throw new SemanticFailure("SEMANTIC_NO_TEXT");
        }
        throw err;
      },
    );

    if (!run.prepared) {
      await write((tx) =>
        tx.segmentationRun.update({
          where: { id: runId },
          data: { prepared: true, quality: digest.quality },
        }),
      );
    }

    const correction = documentTypeSchema.nullable().parse(run.correction);
    const checkpoint = createCheckpointRunner({
      env,
      runId,
      workspaceId,
      settings,
      signal: stop.signal,
      assertActive,
      findSaved: (key) =>
        db.semanticCheckpoint.findUnique({
          where: { runId_workspaceId_phase_window: key },
          select: { result: true, calls: true, repairs: true },
        }),
      reserveCall: ({ runId: rId, workspaceId: wId, phase, window, model }) =>
        write((tx) =>
          tx.semanticCheckpoint.upsert({
            where: {
              runId_workspaceId_phase_window: {
                runId: rId,
                workspaceId: wId,
                phase,
                window,
              },
            },
            create: {
              runId: rId,
              workspaceId: wId,
              phase,
              window,
              model,
              calls: 1,
            },
            update: { calls: { increment: 1 } },
          }),
        ).then(() => undefined),
      saveResult: (key, res) =>
        write((tx) =>
          tx.semanticCheckpoint.update({
            where: { runId_workspaceId_phase_window: key },
            data: {
              result: res.result as Prisma.InputJsonValue,
              model: res.model,
              usage: res.usage ?? Prisma.JsonNull,
            },
          }),
        ).then(() => undefined),
      recordRepair: (key) =>
        write((tx) =>
          tx.semanticCheckpoint.update({
            where: { runId_workspaceId_phase_window: key },
            data: { repairs: { increment: 1 } },
          }),
        ).then(() => undefined),
    });

    const { classification, decision, draft } = await runIndexingWorkflow(
      {
        fileName: run.fileName,
        correction,
        classifierModel: run.classifierModel,
        segmenterModel: run.segmenterModel,
        settings,
        digest,
      },
      checkpoint,
      (name, completed, total) => stage(name, completed, total).then(() => undefined),
      async (cls, dec) => {
        await write((tx) =>
          tx.segmentationRun.update({
            where: { id: runId },
            data: { classification: cls, decision: dec },
          }),
        );
      },
    );

    await write(async (tx) => {
      await tx.segmentationRevision.create({
        data: { runId, workspaceId, content: draft },
      });
      await tx.segmentationRun.update({
        where: { id: runId },
        data: { status: "AWAITING_REVIEW", classification, decision },
      });
      await tx.processingJob.update({
        where: { id: jobId },
        data: {
          status: "COMPLETED",
          stage: "AWAITING_REVIEW",
          completedAt: new Date(),
          claim: null,
        },
      });
    });
  } catch (error) {
    if (error instanceof StaleSemanticClaim || stop.signal.aborted) return;
    stop.abort();
    const failure =
      error instanceof SemanticFailure
        ? error
        : new SemanticFailure("SEMANTIC_INTERRUPTED", true);
    const retry =
      failure.retryable && run.job.attemptCount + 1 < run.job.maxAttempts;
    try {
      await write(async (tx) => {
        await tx.segmentationRun.update({
          where: { id: runId },
          data: { status: retry ? "QUEUED" : "FAILED" },
        });
        await tx.processingJob.update({
          where: { id: jobId },
          data: {
            status: retry ? "QUEUED" : "FAILED",
            stage: retry ? "SEMANTIC_RETRY_WAIT" : "SEMANTIC_FAILED",
            errorCode: failure.code,
            errorMessage: messages[failure.code],
            claim: null,
            completedAt: retry ? null : new Date(),
          },
        });
      });
    } catch (writeError) {
      if (writeError instanceof StaleSemanticClaim) return;
      throw writeError;
    }
    logger.warn(
      {
        jobId,
        code: failure.code,
        reason: error instanceof Error ? error.name : "UnknownError",
      },
      "Policy indexing attempt did not finish",
    );
    if (retry) throw failure;
  } finally {
    stop.abort();
    clearInterval(watcher);
  }
}
