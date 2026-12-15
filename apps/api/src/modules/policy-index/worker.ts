import { randomUUID } from "node:crypto";
import { Prisma, type Database } from "@policydiff/database";
import { consentVersion, documentTypeSchema } from "@policydiff/contracts";
import type { Env } from "../../config/env.js";
import { logger } from "../../infrastructure/logger.js";
import { loadDocumentDigest } from "./digest.js";
import { createCheckpointRunner, runIndexingWorkflow } from "./chain.js";
import {
  IndexingFailure,
  indexVersion,
  promptVersion,
  settingsSchema,
} from "./model.js";

export const indexSourceStatuses = ["EXTRACTED", "NEEDS_REVIEW"];

export type PolicyIndexPayload = {
  jobId: string;
  workspaceId: string;
  documentId: string;
  runId: string;
};

export class StaleIndexingClaim extends Error {}

export async function lockIndexingSource(
  tx: Prisma.TransactionClient,
  documentId: string,
  workspaceId: string,
) {
  const locked = await tx.sourceDocument.updateMany({
    where: {
      id: documentId,
      workspaceId,
      status: { in: indexSourceStatuses },
    },
    data: { updatedAt: new Date() },
  });
  return locked.count === 1;
}

const messages: Record<string, string> = {
  INDEX_INPUT_LIMIT:
    "This document's structural index exceeds the configured model input limit.",
  INDEX_NO_TEXT:
    "The published extraction has no readable text to index.",
  INDEX_INVALID_OUTPUT:
    "Gemini did not return a valid page-indexed proposal within the repair budget.",
  INDEX_PROVIDER_UNAVAILABLE:
    "The model service was unavailable within the job retry budget.",
  INDEX_MODEL_UNAVAILABLE:
    "The configured Gemini model or credentials could not be used.",
  INDEX_RETRY_LIMIT: "This processing run exhausted its retry budget.",
  INDEX_VERSION_CHANGED:
    "The indexing configuration changed. Start a new run.",
  INDEX_INTERRUPTED: "Policy indexing was interrupted. Retry the document.",
};

async function claimPolicyIndexRun(
  db: Database,
  payload: PolicyIndexPayload,
  claim: string,
) {
  const { jobId, workspaceId, documentId, runId } = payload;
  return db.$transaction(async (tx) => {
    if (!(await lockIndexingSource(tx, documentId, workspaceId))) return null;
    const row = await tx.policyIndexRun.findFirst({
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
      row.job.kind !== "POLICY_INDEX" ||
      !["QUEUED", "RUNNING"].includes(row.job.status)
    )
      return null;

    if (row.job.attemptCount >= row.job.maxAttempts) {
      await tx.policyIndexRun.update({
        where: { id: runId },
        data: { status: "FAILED" },
      });
      await tx.processingJob.update({
        where: { id: jobId },
        data: {
          status: "FAILED",
          stage: "INDEX_FAILED",
          claim: null,
          completedAt: new Date(),
          errorCode: "INDEX_RETRY_LIMIT",
          errorMessage: messages.INDEX_RETRY_LIMIT,
        },
      });
      return null;
    }

    await tx.policyIndexRun.update({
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

export async function processPolicyIndex(
  db: Database,
  env: Env,
  payload: PolicyIndexPayload,
) {
  const { jobId, workspaceId, documentId, runId } = payload;
  const claim = randomUUID();
  const run = await claimPolicyIndexRun(db, payload, claim);
  if (!run) return;

  const stop = new AbortController();
  async function assertActive() {
    const active = await db.processingJob.findFirst({
      where: {
        id: jobId,
        claim,
        status: "RUNNING",
        policyIndexRun: {
          status: "RUNNING",
          extraction: {
            status: "PUBLISHED",
            document: { status: { in: indexSourceStatuses } },
          },
        },
      },
      select: { id: true },
    });
    if (!active) {
      stop.abort();
      throw new StaleIndexingClaim();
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
      if (!(await lockIndexingSource(tx, documentId, workspaceId)))
        throw new StaleIndexingClaim();
      const owned = await tx.processingJob.findFirst({
        where: { id: jobId, claim, status: "RUNNING" },
        select: { id: true },
      });
      if (!owned) throw new StaleIndexingClaim();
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
    if (
      run.promptVersion !== promptVersion ||
      run.indexVersion !== indexVersion
    )
      throw new IndexingFailure("INDEX_VERSION_CHANGED");
    const settings = settingsSchema.parse(run.settings);
    const correction = run.correction
      ? documentTypeSchema.parse(run.correction)
      : null;

    let digest;
    try {
      digest = await loadDocumentDigest(db, run.extractionId, assertActive);
    } catch (err) {
      if (err instanceof Error && err.message === "INDEX_NO_TEXT") {
        throw new IndexingFailure("INDEX_NO_TEXT");
      }
      throw err;
    }

    if (!run.prepared) {
      await write((tx) =>
        tx.policyIndexRun.update({
          where: { id: runId },
          data: { prepared: true, quality: digest.quality },
        }),
      );
    }

    const checkpoint = createCheckpointRunner({
      env,
      runId,
      workspaceId,
      settings,
      signal: stop.signal,
      assertActive,
      findSaved: (key) =>
        db.policyIndexCheckpoint.findUnique({
          where: { runId_workspaceId_phase_window: key },
          select: { result: true, calls: true, repairs: true },
        }),
      reserveCall: ({ runId: rId, workspaceId: wId, phase, window, model }) =>
        write((tx) =>
          tx.policyIndexCheckpoint.upsert({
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
          tx.policyIndexCheckpoint.update({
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
          tx.policyIndexCheckpoint.update({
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
          tx.policyIndexRun.update({
            where: { id: runId },
            data: { classification: cls, decision: dec },
          }),
        );
      },
    );

    await write(async (tx) => {
      await tx.policyIndexRevision.create({
        data: { runId, workspaceId, content: draft },
      });
      await tx.policyIndexRun.update({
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
    if (error instanceof StaleIndexingClaim || stop.signal.aborted) return;
    stop.abort();
    const failure =
      error instanceof IndexingFailure
        ? error
        : new IndexingFailure("INDEX_INTERRUPTED", true);
    const retry =
      failure.retryable && run.job.attemptCount + 1 < run.job.maxAttempts;
    try {
      await write(async (tx) => {
        await tx.policyIndexRun.update({
          where: { id: runId },
          data: { status: retry ? "QUEUED" : "FAILED" },
        });
        await tx.processingJob.update({
          where: { id: jobId },
          data: {
            status: retry ? "QUEUED" : "FAILED",
            stage: retry ? "INDEX_RETRY_WAIT" : "INDEX_FAILED",
            claim: null,
            completedAt: retry ? null : new Date(),
            errorCode: failure.code,
            errorMessage: messages[failure.code] ?? messages.INDEX_INTERRUPTED,
          },
        });
      });
    } catch (cleanupError) {
      if (!(cleanupError instanceof StaleIndexingClaim)) {
        logger.warn(
          { jobId, code: "INDEX_FAILURE_RECORD" },
          "Policy indexing failure status will reconcile",
        );
      }
    }
    if (retry) throw failure;
  } finally {
    stop.abort();
    clearInterval(watcher);
  }
}
