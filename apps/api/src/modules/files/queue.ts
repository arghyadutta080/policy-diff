import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import { activeDocumentStatuses } from "@policydiff/contracts";
import type { Database } from "@policydiff/database";
import type { Env } from "../../config/env.js";
import { logger } from "../../infrastructure/logger.js";
import { storageAdapter } from "../../infrastructure/storage.js";
import { processDocument, type ProcessingPayload } from "./processing.js";
import {
  lockIndexingSource,
  processPolicyIndex,
  type PolicyIndexPayload,
} from "../policy-index/worker.js";

const queueName = "document-extraction";
type QueuePayload = ProcessingPayload | PolicyIndexPayload;

export function documentQueue(env: Env, db: Database) {
  const producer = new Redis(env.REDIS_URL, {
    connectTimeout: 10_000,
    commandTimeout: 5000,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    retryStrategy: () => 3000,
  });
  producer.on("error", () =>
    logger.warn(
      { code: "REDIS_PRODUCER_UNAVAILABLE" },
      "Queue producer connection unavailable",
    ),
  );

  const queue = new Queue<QueuePayload>(queueName, {
    connection: producer,
    prefix: env.QUEUE_PREFIX,
  });
  queue.on("error", () =>
    logger.warn({ code: "QUEUE_UNAVAILABLE" }, "Queue unavailable"),
  );

  const consumer =
    env.APP_MODE === "api"
      ? undefined
      : new Redis(env.REDIS_URL, {
          connectTimeout: 10_000,
          maxRetriesPerRequest: null,
          retryStrategy: () => 3000,
        });
  consumer?.on("error", () =>
    logger.warn(
      { code: "REDIS_WORKER_UNAVAILABLE" },
      "Worker connection unavailable",
    ),
  );

  const worker =
    consumer &&
    new Worker<QueuePayload>(
      queueName,
      (job) =>
        "runId" in job.data
          ? processPolicyIndex(db, env, job.data)
          : processDocument(db, env, job.data),
      {
        connection: consumer,
        prefix: env.QUEUE_PREFIX,
        concurrency: env.WORKER_CONCURRENCY,
        lockDuration: 60_000,
        maxStalledCount: 2,
      },
    );
  worker?.on("error", () =>
    logger.error({ code: "WORKER_ERROR" }, "Document worker error"),
  );
  worker?.on("failed", (job) =>
    logger.warn({ jobId: job?.id }, "Document queue attempt failed"),
  );

  async function reconcile() {
    const cancelled = await db.processingJob.findMany({
      where: {
        status: "CANCELLED",
        completedAt: { gt: new Date(Date.now() - 120_000) },
      },
      orderBy: { completedAt: "desc" },
      take: 30,
      select: { id: true },
    });

    for (const job of cancelled) {
      if (closing) return;
      const item = await queue.getJob(job.id);
      const state = await item?.getState();
      if (
        state === "waiting" ||
        state === "delayed" ||
        state === "prioritized"
      ) {
        // A worker can claim the queue item between getState and remove.
        await item?.remove().catch(() => {});
      }
    }

    const jobs = await db.processingJob.findMany({
      where: {
        OR: [
          { status: "QUEUED" },
          {
            status: "RUNNING",
            updatedAt: { lt: new Date(Date.now() - 180_000) },
          },
        ],
      },
      orderBy: { updatedAt: "asc" },
      take: 30,
    });

    for (const job of jobs) {
      if (closing) return;
      const existing = await queue.getJob(job.id);
      const state = await existing?.getState();
      if (
        state === "failed" ||
        state === "completed" ||
        (!existing && job.attemptCount >= job.maxAttempts)
      ) {
        await db.$transaction(async (tx) => {
          if (job.kind === "POLICY_INDEX" && job.policyIndexRunId) {
            if (
              !(await lockIndexingSource(tx, job.documentId, job.workspaceId))
            )
              return;
            const changed = await tx.processingJob.updateMany({
              where: {
                id: job.id,
                status: job.status,
                updatedAt: job.updatedAt,
              },
              data: {
                status: "FAILED",
                stage: "INDEX_FAILED",
                claim: null,
                completedAt: new Date(),
                errorCode: "INDEX_INTERRUPTED",
                errorMessage:
                  "Policy indexing was interrupted. Retry the document.",
              },
            });
            if (changed.count)
              await tx.policyIndexRun.updateMany({
                where: {
                  id: job.policyIndexRunId,
                  workspaceId: job.workspaceId,
                  status: { in: ["QUEUED", "RUNNING"] },
                },
                data: { status: "FAILED" },
              });
            return;
          }
          if (!job.extractionId) return;
          const locked = await tx.sourceDocument.updateMany({
            where: {
              id: job.documentId,
              workspaceId: job.workspaceId,
              status: {
                in: [
                  ...activeDocumentStatuses,
                  "EXTRACTED",
                  "NEEDS_REVIEW",
                  "UNSUPPORTED_SCAN",
                ],
              },
            },
            data: { updatedAt: new Date() },
          });
          if (!locked.count) return;
          const doc = await tx.sourceDocument.findUnique({
            where: { id: job.documentId },
            select: { status: true },
          });
          if (!doc) return;

          const changed = await tx.processingJob.updateMany({
            where: { id: job.id, status: job.status, updatedAt: job.updatedAt },
            data: {
              status: "FAILED",
              stage: "EXTRACTION_FAILED",
              claim: null,
              completedAt: new Date(),
              errorCode: "PROCESSING_INTERRUPTED",
              errorMessage: "Processing was interrupted. Try again.",
            },
          });
          if (changed.count) {
            await tx.documentPage.deleteMany({
              where: { extractionId: job.extractionId },
            });
            await tx.documentExtraction.update({
              where: { id: job.extractionId },
              data: { status: "FAILED", completedAt: new Date() },
            });
            if (activeDocumentStatuses.includes(doc.status)) {
              await tx.sourceDocument.update({
                where: { id: job.documentId },
                data: { status: "EXTRACTION_FAILED" },
              });
            }
          }
        });
      } else if (!existing) {
        const ids = {
          jobId: job.id,
          workspaceId: job.workspaceId,
          documentId: job.documentId,
        }
        const data = job.policyIndexRunId
          ? { ...ids, runId: job.policyIndexRunId }
          : job.extractionId
            ? { ...ids, extractionGenerationId: job.extractionId }
            : null;
        if (!data) continue;
        await queue.add(
          job.kind === "POLICY_INDEX" ? "index" : "extract",
          data,
          {
            jobId: job.id,
            attempts: Math.max(1, job.maxAttempts - job.attemptCount),
            backoff: { type: "exponential", delay: env.JOB_BACKOFF_MS },
            removeOnComplete: { age: 86_400, count: 1000 },
            removeOnFail: { age: 604_800, count: 1000 },
          },
        );
        await db.processingJob.updateMany({
          where: { id: job.id, status: job.status, updatedAt: job.updatedAt },
          data: { updatedAt: new Date() },
        });
      }
    }
  }

  async function cleanup() {
    const now = new Date();
    const expired = await db.sourceDocument.findMany({
      where: {
        OR: [
          {
            status: { in: ["UPLOAD_PENDING", "UPLOAD_FAILED"] },
            upload: { expiresAt: { lte: now }, finalizedAt: null },
          },
          {
            status: "DELETION_PENDING",
            OR: [{ upload: null }, { upload: { expiresAt: { lte: now } } }],
          },
        ],
      },
      select: { id: true, workspaceId: true, objectKey: true },
      take: 10,
      orderBy: { updatedAt: "asc" },
    });
    if (!expired.length) return;

    const storage = storageAdapter(env);
    await storage.assertPrivate();

    for (const document of expired) {
      if (closing) return;
      const { id, workspaceId, objectKey } = document;
      const eligible = await db.sourceDocument.updateMany({
        where: {
          id,
          workspaceId,
          OR: [
            {
              status: { in: ["UPLOAD_PENDING", "UPLOAD_FAILED"] },
              upload: { expiresAt: { lte: now }, finalizedAt: null },
            },
            { status: "DELETION_PENDING" },
          ],
        },
        data: { status: "DELETION_PENDING" },
      });
      if (!eligible.count) continue;

      try {
        await storage.remove(workspaceId, objectKey);
        await db.$transaction(async (tx) => {
          await tx.sourceDocument.updateMany({
            where: { workspaceId, duplicateOfId: id, status: "DUPLICATE" },
            data: { duplicateOfId: null, status: "UPLOADED" },
          });
          await tx.sourceDocument.deleteMany({
            where: { id, workspaceId, status: "DELETION_PENDING" },
          });
        });
      } catch {
        logger.warn(
          { documentId: id, code: "CLEANUP_PENDING" },
          "Private file cleanup will retry",
        );
      }
    }
  }

  let closing = false;
  let pending: Promise<void> | undefined;

  function dispatch() {
    if (closing || pending) return;
    pending = Promise.allSettled([reconcile(), cleanup()])
      .then((results) => {
        for (const result of results) {
          if (result.status === "rejected") {
            logger.warn(
              { code: "DOCUMENT_MAINTENANCE_PENDING" },
              "Document maintenance will retry",
            );
          }
        }
      })
      .finally(() => {
        pending = undefined;
      });
  }

  const timer = setInterval(dispatch, 15_000);
  dispatch();

  return {
    dispatch,

    async ping() {
      await producer.ping();
      if (worker && (!worker.isRunning() || consumer?.status !== "ready")) {
        throw new Error("WORKER_UNAVAILABLE");
      }
    },

    async close() {
      closing = true;
      clearInterval(timer);
      await pending;
      await worker?.close();
      await queue.close();
      await Promise.allSettled([consumer?.quit(), producer.quit()]);
      consumer?.disconnect();
      producer.disconnect();
    },
  };
}
