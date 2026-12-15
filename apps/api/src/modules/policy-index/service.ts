import type { Database, Prisma } from "@policydiff/database";
import {
  consentVersion,
  type Classification,
  type IndexingQuality,
  type PageRange,
  type PolicyIndexDraft,
  type policyIndexApproveSchema,
  type policyIndexEditSchema,
  type policyIndexStartSchema,
} from "@policydiff/contracts";
import type { z } from "zod";
import type { Env } from "../../config/env.js";
import { HttpError } from "../../lib/http-error.js";
import type { AuthRepository } from "../auth/repository.js";
import { loadDocumentDigest } from "./digest.js";
import { editCategoryDraft, normalizeDraft } from "./draft.js";
import { indexVersion, promptVersion, settingsSchema } from "./model.js";
import { indexSourceStatuses, lockIndexingSource } from "./worker.js";

type StartRequest = z.infer<typeof policyIndexStartSchema>;
type EditRequest = z.infer<typeof policyIndexEditSchema>;
type ApprovalRequest = z.infer<typeof policyIndexApproveSchema>;

const active = ["QUEUED", "RUNNING"];
const finished = ["APPROVED", "PENDING_AMENDMENT_MATCH", "EXCLUDED"];
const statusConflict = () =>
  new HttpError(
    409,
    "INDEX_STATE_CHANGED",
    "The document state changed. Reload to see the latest version.",
  );
const invalidEdit = (message: string) =>
  new HttpError(422, "INDEX_INVALID_EDIT", message);

export function policyIndexService(
  auth: AuthRepository,
  db: Database,
  env: Env,
  dispatch: () => void,
) {
  async function workspace(userId: string) {
    const owner = await auth.workspace(userId);
    if (!owner)
      throw new HttpError(404, "WORKSPACE_NOT_FOUND", "Workspace unavailable.");
    return owner.id;
  }

  async function source(userId: string, id: string) {
    const workspaceId = await workspace(userId);
    const document = await db.sourceDocument.findFirst({
      where: { id, workspaceId, status: { not: "DELETION_PENDING" } },
      select: {
        id: true,
        workspaceId: true,
        status: true,
        originalName: true,
        pageCount: true,
      },
    });
    if (!document)
      throw new HttpError(404, "FILE_NOT_FOUND", "Document not found.");
    return document;
  }

  async function latest(
    tx: Prisma.TransactionClient,
    documentId: string,
    workspaceId: string,
  ) {
    return tx.policyIndexRun.findFirst({
      where: {
        documentId,
        workspaceId,
        status: { not: "SUPERSEDED" },
        extraction: {
          status: { in: ["PUBLISHED", "ARCHIVED"] },
          document: { status: { in: indexSourceStatuses } },
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: {
        revision: {
          include: {
            collection: { select: { id: true } },
            amendment: { select: { id: true } },
          },
        },
        job: {
          select: {
            id: true,
            stage: true,
            status: true,
            completedUnits: true,
            totalUnits: true,
            attemptCount: true,
            maxAttempts: true,
            startedAt: true,
            updatedAt: true,
            errorMessage: true,
          },
        },
      },
    });
  }

  async function review(userId: string, id: string) {
    const document = await source(userId, id);
    return { document, run: await latest(db, id, document.workspaceId) };
  }

  function assertDraft(
    run: Awaited<ReturnType<typeof latest>>,
    runId: string,
    version: number,
  ) {
    if (
      !run?.revision ||
      run.id !== runId ||
      run.status !== "AWAITING_REVIEW" ||
      run.revision.approvedAt ||
      run.revision.version !== version
    )
      throw statusConflict();
    return { run, revision: run.revision };
  }

  return {
    async detail(userId: string, id: string) {
      const { document, run } = await review(userId, id);
      const latestPublished = await db.documentExtraction.findFirst({
        where: {
          documentId: id,
          workspaceId: document.workspaceId,
          status: "PUBLISHED",
        },
        orderBy: [{ completedAt: "desc" }, { id: "desc" }],
        select: { id: true, pageCount: true },
      });

      const pageCount =
        latestPublished?.pageCount ?? document.pageCount ?? 1;

      return {
        document,
        canStart: indexSourceStatuses.includes(document.status),
        modelConfigured: Boolean(
          env.GEMINI_API_KEY && env.GEMINI_MODEL_SEGMENTATION,
        ),
        extractionOutdated: Boolean(
          run && latestPublished && run.extractionId !== latestPublished.id,
        ),
        indexOutdated: Boolean(
          run &&
          (run.promptVersion !== promptVersion ||
            run.indexVersion !== indexVersion),
        ),
        run: run
          ? {
              id: run.id,
              status: run.status,
              prepared: run.prepared,
              decision: run.decision,
              extractionId: run.extractionId,
              quality: run.quality,
              classification: run.classification,
              correction: run.correction,
              job: run.job,
              revision: run.revision
                ? {
                    ...run.revision,
                    content: normalizeDraft(
                      run.revision.content as unknown as Partial<PolicyIndexDraft>,
                      pageCount,
                    ),
                  }
                : null,
            }
          : null,
      };
    },

    async start(userId: string, id: string, request: StartRequest) {
      if (!env.GEMINI_API_KEY || !env.GEMINI_MODEL_SEGMENTATION) {
        throw new HttpError(
          503,
          "INDEX_NOT_CONFIGURED",
          "Policy indexing requires a configured Gemini API key and model.",
        );
      }
      const { workspaceId } = await source(userId, id);
      const segmenterModel = env.GEMINI_MODEL_SEGMENTATION;
      const classifierModel = env.GEMINI_MODEL_CLASSIFICATION ?? segmenterModel;

      const runId = await db.$transaction(async (tx) => {
        if (!(await lockIndexingSource(tx, id, workspaceId)))
          throw statusConflict();

        const activeExtraction = await tx.processingJob.findFirst({
          where: {
            documentId: id,
            workspaceId,
            kind: "EXTRACTION",
            status: { in: active },
          },
          select: { id: true },
        });
        if (activeExtraction)
          throw new HttpError(
            409,
            "INDEX_STATE_CHANGED",
            "Wait for PDF extraction to finish before indexing policies.",
          );

        const latestPublished = await tx.documentExtraction.findFirst({
          where: {
            documentId: id,
            workspaceId,
            status: "PUBLISHED",
          },
          orderBy: [{ completedAt: "desc" }, { id: "desc" }],
          select: { id: true },
        });
        if (!latestPublished) throw statusConflict();

        const previous = await latest(tx, id, workspaceId);
        if (
          previous &&
          active.includes(previous.status) &&
          !request.documentType &&
          !request.reorganize
        )
          return previous.id;

        if (previous) {
          const canReplace = request.reorganize
            ? !active.includes(previous.status)
            : request.documentType
              ? [
                  "AWAITING_REVIEW",
                  "EXCLUDED",
                  "CANCELLED",
                  "FAILED",
                  "APPROVED",
                ].includes(previous.status)
              : ["FAILED", "CANCELLED"].includes(previous.status);
          if (!canReplace || request.previousRunId !== previous.id)
            throw statusConflict();
          await tx.policyIndexRun.update({
            where: { id: previous.id },
            data: { status: "SUPERSEDED" },
          });
        } else if (
          request.previousRunId ||
          request.documentType ||
          request.reorganize
        )
          throw statusConflict();

        const created = await tx.policyIndexRun.create({
          data: {
            documentId: id,
            workspaceId,
            extractionId: latestPublished.id,
            classifierModel,
            segmenterModel,
            promptVersion,
            indexVersion,
            consentedAt: new Date(),
            consentVersion,
            correction: request.documentType ?? null,
            settings: settingsSchema.parse({
              input: env.SEGMENTATION_MAX_INPUT_TOKENS,
              output: env.SEGMENTATION_MAX_OUTPUT_TOKENS,
              windows: env.SEGMENTATION_MAX_WINDOWS,
              repairs: env.SEGMENTATION_MAX_REPAIR_ATTEMPTS,
              sections: env.SEGMENTATION_MAX_SECTIONS,
            }),
          },
        });
        await tx.processingJob.create({
          data: {
            kind: "POLICY_INDEX",
            policyIndexRunId: created.id,
            documentId: id,
            workspaceId,
            maxAttempts: env.JOB_MAX_ATTEMPTS,
          },
        });
        return created.id;
      });
      dispatch();
      return { runId };
    },

    async cancel(userId: string, id: string, runId: string) {
      const { workspaceId } = await source(userId, id);
      const now = new Date();
      await db.$transaction(async (tx) => {
        if (!(await lockIndexingSource(tx, id, workspaceId)))
          throw statusConflict();
        const run = await latest(tx, id, workspaceId);
        if (!run || run.id !== runId || !active.includes(run.status))
          throw statusConflict();
        await tx.policyIndexRun.update({
          where: { id: runId },
          data: { status: "CANCELLED" },
        });
        await tx.processingJob.update({
          where: { policyIndexRunId: runId },
          data: {
            status: "CANCELLED",
            stage: "CANCELLED",
            cancellationRequestedAt: now,
            completedAt: now,
            claim: null,
          },
        });
      });
      dispatch();
    },

    async edit(
      userId: string,
      id: string,
      runId: string,
      request: EditRequest,
    ) {
      const { workspaceId, pageCount } = await source(userId, id);
      const current = await latest(db, id, workspaceId);
      if (!current?.revision || current.id !== runId) throw statusConflict();
      const digest = await loadDocumentDigest(
        db,
        current.extractionId,
        async () => {},
      );
      const totalPages = digest.pageCount ?? pageCount ?? 1;
      const tocPages =
        (current.revision.content as unknown as Partial<PolicyIndexDraft>)
          .tocPages ?? [];
      const tocSet = new Set(tocPages);
      const allHeadings = digest.headings
        .filter((h) => !tocSet.has(h.pageNumber))
        .map((h) => ({
          title: h.title,
          pageNumber: h.pageNumber,
          blockId: h.blockId,
        }));

      return db.$transaction(async (tx) => {
        if (!(await lockIndexingSource(tx, id, workspaceId)))
          throw statusConflict();
        const { run, revision } = assertDraft(
          await latest(tx, id, workspaceId),
          runId,
          request.version,
        );
        if (
          !["POLICY_BUNDLE", "STANDALONE_POLICY"].includes(run.decision ?? "")
        )
          throw statusConflict();
        if (
          run.decision === "STANDALONE_POLICY" &&
          !["rename", "collection"].includes(request.edit.type)
        ) {
          throw invalidEdit(
            "A standalone policy is kept as one entry. Change document type to split into categories.",
          );
        }
        const draft = editCategoryDraft(
          revision.content as unknown as PolicyIndexDraft,
          request.edit,
          totalPages,
          allHeadings,
          settingsSchema.parse(run.settings).sections,
          invalidEdit,
        );
        return tx.policyIndexRevision.update({
          where: { id: revision.id },
          data: {
            content: draft as unknown as Prisma.InputJsonValue,
            version: { increment: 1 },
          },
          select: { id: true, version: true, content: true, approvedAt: true },
        });
      });
    },

    async approve(
      userId: string,
      id: string,
      runId: string,
      request: ApprovalRequest,
    ) {
      const { workspaceId, pageCount: docPageCount } = await source(userId, id);
      const now = new Date();
      return db.$transaction(
        async (tx) => {
          if (!(await lockIndexingSource(tx, id, workspaceId)))
            throw statusConflict();
          const { run, revision } = assertDraft(
            await latest(tx, id, workspaceId),
            runId,
            request.version,
          );
          if (revision.collection || revision.amendment)
            throw statusConflict();
          const type = run.decision;
          if (!type || type === "UNCERTAIN") throw statusConflict();
          if (finished.includes(run.status)) throw statusConflict();

          const draft = normalizeDraft(
            revision.content as unknown as Partial<PolicyIndexDraft>,
            docPageCount ?? 1,
          );
          const pageCount = Math.max(1, draft.pageCount ?? docPageCount ?? 1);
          let status = "EXCLUDED";

          if (type === "POLICY_BUNDLE" || type === "STANDALONE_POLICY") {
            if (
              !draft.categories.length ||
              (type === "STANDALONE_POLICY" && draft.categories.length !== 1)
            )
              throw statusConflict();

            for (const category of draft.categories) {
              const ranges: PageRange[] = category.pageRanges;
              if (
                !ranges.length ||
                ranges.some(
                  (r) =>
                    r.startPage < 1 ||
                    r.endPage > pageCount ||
                    r.startPage > r.endPage,
                )
              ) {
                throw invalidEdit(
                  `Category "${category.title}" has invalid page boundaries.`,
                );
              }
            }
            const quality = run.quality as unknown as IndexingQuality;
            if (
              (quality.missingText ||
                quality.truncated ||
                quality.uncertainOrder) &&
              !request.acknowledgeUnresolved
            ) {
              throw invalidEdit(
                "Acknowledge source extraction notes before approving.",
              );
            }
            const collection = await tx.policyCollection.create({
              data: {
                revisionId: revision.id,
                runId,
                workspaceId,
                title: draft.title,
                description: draft.description,
              },
            });
            await tx.policyCategory.createMany({
              data: draft.categories.map((category, position) => ({
                id: category.id,
                collectionId: collection.id,
                runId,
                workspaceId,
                position,
                title: category.title,
                canonicalTopic: category.canonicalTopic,
                description: category.description,
                startPage: category.startPage,
                endPage: category.endPage,
                pageRanges:
                  category.pageRanges as unknown as Prisma.InputJsonValue,
                headings: category.headings as unknown as Prisma.InputJsonValue,
              })),
            });
            status = "APPROVED";
          } else if (type === "CIRCULAR_OR_AMENDMENT") {
            const classification =
              run.classification as unknown as Classification;
            await tx.pendingAmendment.create({
              data: {
                revisionId: revision.id,
                runId,
                workspaceId,
                details: classification,
              },
            });
            status = "PENDING_AMENDMENT_MATCH";
          }

          await tx.policyIndexRevision.update({
            where: { id: revision.id },
            data: { approvedAt: now },
          });
          await tx.policyIndexRun.update({
            where: { id: runId },
            data: { status },
          });
          await tx.processingJob.updateMany({
            where: { policyIndexRunId: runId, status: "COMPLETED" },
            data: { stage: status },
          });
          return { revisionId: revision.id, status };
        },
        { timeout: 20000 },
      );
    },

    async library(userId: string, offset: number) {
      const workspaceId = await workspace(userId);
      const [collections, amendments] = await Promise.all([
        db.policyCollection.findMany({
          where: {
            workspaceId,
            revision: {
              run: {
                status: "APPROVED",
                extraction: {
                  document: { status: { not: "DELETION_PENDING" } },
                },
              },
            },
          },
          skip: offset,
          take: 20,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: {
            id: true,
            title: true,
            description: true,
            categories: {
              orderBy: [{ startPage: "asc" }, { position: "asc" }],
              select: {
                id: true,
                title: true,
                description: true,
                startPage: true,
                endPage: true,
                pageRanges: true,
                headings: true,
              },
            },
            revision: {
              select: {
                run: {
                  select: {
                    documentId: true,
                    extraction: {
                      select: {
                        pageCount: true,
                        document: {
                          select: { originalName: true, pageCount: true },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        }),
        db.pendingAmendment.findMany({
          where: {
            workspaceId,
            revision: {
              run: {
                status: "PENDING_AMENDMENT_MATCH",
                extraction: {
                  document: { status: { not: "DELETION_PENDING" } },
                },
              },
            },
          },
          skip: offset,
          take: 20,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: {
            id: true,
            details: true,
            revision: {
              select: {
                run: {
                  select: {
                    documentId: true,
                    extraction: {
                      select: { document: { select: { originalName: true } } },
                    },
                  },
                },
              },
            },
          },
        }),
      ]);

      return {
        collections: collections.map(
          ({ id, title, description, categories, revision }) => {
            const doc = revision.run.extraction.document;
            const docPages =
              revision.run.extraction.pageCount ?? doc.pageCount ?? null;
            return {
              id,
              title,
              description,
              documentId: revision.run.documentId,
              documentName: doc.originalName,
              pageCount: docPages,
              categories: categories.map((cat) => {
                const rawRanges = Array.isArray(cat.pageRanges)
                  ? (cat.pageRanges as unknown as PageRange[])
                  : [];
                const pageRanges = rawRanges.length
                  ? rawRanges
                  : [{ startPage: cat.startPage, endPage: cat.endPage }];
                const headingsCount = Array.isArray(cat.headings)
                  ? cat.headings.length
                  : 0;
                return {
                  id: cat.id,
                  title: cat.title,
                  description: cat.description,
                  startPage: cat.startPage,
                  endPage: cat.endPage,
                  pageRanges,
                  headingsCount,
                };
              }),
            };
          },
        ),
        amendments: amendments.map(({ id, details, revision }) => ({
          id,
          documentId: revision.run.documentId,
          title: revision.run.extraction.document.originalName,
          topics: orderedStrings(
            (details as unknown as Classification).affectedTopics ?? [],
          ),
        })),
      };
    },
  };
}

function orderedStrings(values: string[]) {
  return [...new Set(values)];
}
