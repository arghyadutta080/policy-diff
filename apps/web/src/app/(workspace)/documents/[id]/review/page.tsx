"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FileSearch,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import {
  consentVersion,
  type Classification,
  type DocumentType,
  type DraftEdit,
  type IndexingQuality,
  type PolicyIndexDraft,
} from "@policydiff/contracts";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { IndexStatusBadge } from "@/features/documents/index-status-badge";
import { documentTypes } from "@/features/documents/policy-index-labels";
import { PolicyCategoryEditor } from "@/features/documents/policy-category-editor";
import { PolicyReaderPreview } from "@/features/documents/policy-reader-preview";
import {
  PolicyIndexProgress,
  type PolicyIndexJobProgress,
} from "@/features/documents/policy-index-progress";

type Review = {
  document: {
    originalName: string;
    status: string;
    pageCount: number | null;
  };
  canStart: boolean;
  modelConfigured: boolean;
  extractionOutdated: boolean;
  indexOutdated?: boolean;
  run: null | {
    id: string;
    status: string;
    prepared: boolean;
    decision: DocumentType | null;
    extractionId: string;
    quality: IndexingQuality;
    classification: Classification | null;
    job: PolicyIndexJobProgress | null;
    revision: {
      id: string;
      version: number;
      approvedAt: string | null;
      content: PolicyIndexDraft;
    } | null;
  };
};

function ReviewWorkspace() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const params = useSearchParams();
  const client = useQueryClient();

  const initialCategory = params.get("category") ?? params.get("section");
  const initialPage = Number(params.get("page")) || null;

  const [consent, setConsent] = useState(false);
  const [correction, setCorrection] = useState<
    Exclude<DocumentType, "UNCERTAIN"> | ""
  >("");
  const [selectedId, setSelectedId] = useState<string | null>(initialCategory);
  const [targetPage, setTargetPage] = useState<number | null>(initialPage);
  const [acknowledge, setAcknowledge] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const path = `/policy-index/documents/${id}`;

  // Sync active category & page focus to URL for browser reload persistence.
  useEffect(() => {
    const next = new URLSearchParams();
    if (selectedId) next.set("category", selectedId);
    if (targetPage !== null && targetPage > 0)
      next.set("page", String(targetPage));
    const nextQuery = next.toString();
    const currentQuery = window.location.search.replace(/^\?/, "");
    if (nextQuery !== currentQuery) {
      router.replace(
        nextQuery ? `?${nextQuery}` : `/documents/${id}/review`,
        { scroll: false },
      );
    }
  }, [selectedId, targetPage, id, router]);

  const state = useQuery({
    queryKey: ["policy-index-review", id],
    queryFn: ({ signal }) => api<Review>(path, { signal }),
    refetchInterval: (query) =>
      query.state.error
        ? 15_000
        : ["QUEUED", "RUNNING"].includes(query.state.data?.run?.status ?? "")
          ? 2000
          : false,
  });

  const run = state.data?.run;
  const classification = run?.classification;
  const revision = run?.revision;
  const type = classification?.documentType ?? run?.decision ?? undefined;
  const runPath = `${path}/runs/${run?.id ?? ""}`;
  const active = Boolean(run && ["QUEUED", "RUNNING"].includes(run.status));
  const editable = run?.status === "AWAITING_REVIEW" && !revision?.approvedAt;
  const hasPolicy = type === "POLICY_BUNDLE" || type === "STANDALONE_POLICY";
  const quality = run?.quality;
  const pageCount =
    revision?.content.pageCount ?? state.data?.document.pageCount ?? 1;

  const needsAcknowledgement =
    hasPolicy &&
    Boolean(
      quality?.missingText || quality?.truncated || quality?.uncertainOrder,
    );

  const canReindex = Boolean(
    run &&
      ["APPROVED", "AWAITING_REVIEW", "EXCLUDED", "PENDING_AMENDMENT_MATCH", "FAILED", "CANCELLED"].includes(
        run.status,
      ),
  );

  const selectedCategory =
    hasPolicy && revision
      ? (revision.content.categories.find((c) => c.id === selectedId) ??
        revision.content.categories[0] ??
        null)
      : null;

  async function mutate(
    target: string,
    body: unknown,
    success: string,
    method = "POST",
  ): Promise<boolean> {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await api(target, { method, body: JSON.stringify(body) });
      setMessage(success);
      return true;
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not update policy index.",
      );
      return false;
    } finally {
      await state.refetch();
      void client.invalidateQueries({ queryKey: ["files"] });
      void client.invalidateQueries({ queryKey: ["policy-library"] });
      void client.invalidateQueries({ queryKey: ["activity"] });
      setBusy(false);
    }
  }

  async function start(reorganize = false) {
    if (!consent) return;
    const ok = await mutate(
      `${path}/runs`,
      {
        consent: consentVersion,
        previousRunId: run?.id,
        documentType: correction || undefined,
        reorganize: reorganize || undefined,
      },
      "Policy indexing queued. Progress is checkpointed across reloads.",
    );
    if (ok) {
      setTargetPage(null);
      setSelectedId(null);
      setAcknowledge(false);
      setCorrection("");
      setConsent(false);
    }
  }

  function edit(operation: DraftEdit): Promise<boolean> {
    if (!revision) return Promise.resolve(false);
    return mutate(
      `${runPath}/draft`,
      { version: revision.version, edit: operation },
      "Category changes saved.",
      "PATCH",
    );
  }

  if (state.isPending) return <p role="status">Loading policy index…</p>;
  if (state.error || !state.data)
    return (
      <section className="card">
        <p role="alert">{state.error?.message ?? "Document unavailable."}</p>
        <Button variant="outline" asChild>
          <Link href="/vault">Back to vault</Link>
        </Button>
      </section>
    );

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Link
          className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-700 hover:underline"
          href="/vault"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to vault
        </Link>
        <Link
          className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-700 hover:underline"
          href={`/documents/${id}`}
        >
          <FileSearch className="h-4 w-4" aria-hidden="true" />
          Inspect extracted blocks
        </Link>
      </div>

      <section className="card mb-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <span className="eyebrow">Policy category index & review</span>
            <h1 className="mt-1 mb-2 text-2xl sm:text-3xl break-words">
              {state.data.document.originalName}
            </h1>
          </div>
          {run?.job && (
            <div role="status">
              <IndexStatusBadge value={run.job.stage} active={active} />
            </div>
          )}
        </div>

        {!state.data.canStart && (
          <p className="mb-0 text-sm text-slate-600">
            Policy indexing requires a published text extraction.
          </p>
        )}

        {active && run?.job && (
          <PolicyIndexProgress
            job={run.job}
            prepared={run.prepared}
            decision={run.decision ?? type ?? null}
            busy={busy}
            onCancel={() =>
              void mutate(`${runPath}/cancel`, {}, "Indexing cancelled.")
            }
          />
        )}

        {(state.data.extractionOutdated || state.data.indexOutdated) && (
          <div
            role="status"
            className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950"
          >
            <span>
              {state.data.indexOutdated
                ? "This run used the older granular block segmenter. Approve Gemini consent below and click Re-index categories to build the clean page-range policy index."
                : "A newer PDF text extraction is available for this document. Approve consent below to re-index using the updated extraction."}
            </span>
          </div>
        )}

        {message && (
          <p
            role="status"
            className="mt-3 mb-0 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-medium text-blue-900"
          >
            {message}
          </p>
        )}
        {error && (
          <p role="alert" className="mt-3 mb-0">
            {error}
          </p>
        )}
        {run?.job?.errorMessage && !active && (
          <p role="alert" className="mt-3 mb-0">
            {run.job.errorMessage}
          </p>
        )}
        {run?.job?.errorMessage && active && (
          <p
            role="status"
            className="mt-3 mb-0 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950"
          >
            Prior attempt note: {run.job.errorMessage}
          </p>
        )}
      </section>

      <div className="grid gap-6 items-start lg:grid-cols-[minmax(0,1.1fr)_minmax(360px,1fr)]">
        <div className="min-w-0 space-y-6">
          {classification && (
            <section className="card">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h2 className="mb-0">
                  {documentTypes[classification.documentType]}
                </h2>
                {run?.status === "APPROVED" && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Indexed in vault
                  </span>
                )}
                {active && !revision && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-800">
                    <span
                      className="h-1.5 w-1.5 rounded-full bg-blue-600 animate-pulse"
                      aria-hidden="true"
                    />
                    Detected · building categories
                  </span>
                )}
              </div>
              <p className="text-sm text-slate-700">{classification.reason}</p>
              {classification.evidencePages.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {classification.evidencePages.map((pageNo) => (
                    <button
                      type="button"
                      key={pageNo}
                      className="rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-800 hover:bg-blue-100"
                      onClick={() => setTargetPage(pageNo)}
                    >
                      Evidence page {pageNo}
                    </button>
                  ))}
                </div>
              )}

              {type === "UNCERTAIN" && (
                <p className="mt-3 mb-0 text-sm font-medium text-amber-900">
                  Confirm the document type below to continue.
                </p>
              )}
              {type === "NON_POLICY_DOCUMENT" && (
                <p className="mt-3 mb-0 text-sm text-slate-600">
                  The PDF remains in your vault as a source document.
                </p>
              )}
              {type === "CIRCULAR_OR_AMENDMENT" && (
                <div className="mt-4 border-t border-slate-200 pt-3">
                  <h3 className="mb-2 text-sm font-semibold text-slate-900">
                    Affected topics and references
                  </h3>
                  {!classification.facts.length && (
                    <p className="text-sm text-slate-500">
                      No explicit references were verified in the source pages.
                    </p>
                  )}
                  <ul className="space-y-2">
                    {classification.facts.map((fact) => (
                      <li
                        key={`${fact.kind}-${fact.page}-${fact.quote}`}
                        className="rounded-lg border border-slate-200 bg-slate-50 p-2.5"
                      >
                        <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                          {fact.kind === "effective_date"
                            ? "Stated effective date"
                            : fact.kind === "reference"
                              ? "Policy or clause reference"
                              : "Affected topic"}
                        </span>
                        <button
                          type="button"
                          className="text-left text-sm font-medium text-blue-700 hover:underline"
                          onClick={() => setTargetPage(fact.page)}
                        >
                          &ldquo;{fact.quote}&rdquo; (Page {fact.page})
                        </button>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-3 mb-0 text-xs text-slate-500">
                    Policy matching against your vault categories arrives in
                    Milestone 5.
                  </p>
                </div>
              )}
            </section>
          )}

          {hasPolicy && revision && (
            <PolicyCategoryEditor
              key={run!.id}
              draft={revision.content}
              version={revision.version}
              pageCount={pageCount}
              editable={editable}
              approved={run?.status === "APPROVED"}
              standalone={type === "STANDALONE_POLICY"}
              busy={busy}
              selectedId={selectedCategory?.id ?? null}
              onSelectCategory={(nextId) => {
                setSelectedId(nextId);
                setTargetPage(null);
              }}
              onSelectPage={setTargetPage}
              edit={edit}
            />
          )}

          {editable && revision && type && type !== "UNCERTAIN" && (
            <section className="card">
              <h2 className="mb-2">Approve policy index</h2>
              <p className="text-sm text-slate-600">
                Approving saves these policy categories and their PDF page
                ranges into your Vault for fast bounded reading and future
                comparisons.
              </p>
              {needsAcknowledgement && (
                <label className="mb-4 flex items-center gap-2.5 text-sm font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={acknowledge}
                    onChange={(event) => setAcknowledge(event.target.checked)}
                  />
                  I reviewed the category page bounds and extraction quality
                  notes.
                </label>
              )}
              <Button
                disabled={busy || (needsAcknowledgement && !acknowledge)}
                onClick={() =>
                  void mutate(
                    `${runPath}/approve`,
                    {
                      version: revision.version,
                      acknowledgeUnresolved: acknowledge,
                    },
                    "Policy index approved and added to your Vault.",
                  )
                }
              >
                {hasPolicy
                  ? "Approve policy index"
                  : type === "CIRCULAR_OR_AMENDMENT"
                    ? "Save pending amendment"
                    : "Keep as source only"}
              </Button>
            </section>
          )}

          {quality && Object.values(quality).some(Boolean) && (
            <section className="rounded-xl border border-amber-200 bg-amber-50 p-4">
              <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-amber-950">
                <AlertTriangle
                  className="h-4 w-4 text-amber-700"
                  aria-hidden="true"
                />
                Source quality notes
              </div>
              <ul className="mb-0 list-disc space-y-1 pl-5 text-xs text-amber-900">
                {quality.missingText && (
                  <li>Some pages contain little or no extractable text.</li>
                )}
                {quality.truncated && (
                  <li>
                    Extraction hit a safety limit and some source text is
                    unavailable.
                  </li>
                )}
                {quality.uncertainOrder && (
                  <li>Table or multi-column layout is present on some pages.</li>
                )}
              </ul>
            </section>
          )}

          {state.data.canStart && (!run || canReindex) && (
            <section className="card">
              <div className="mb-2 flex items-center gap-2">
                <ShieldCheck
                  className="h-4 w-4 text-blue-700"
                  aria-hidden="true"
                />
                <h2 className="mb-0">
                  {run ? "Re-index or change document type" : "Index policies"}
                </h2>
              </div>

              {run && (
                <label className="mb-3 block text-xs font-medium text-slate-700">
                  Optional document type override
                  <select
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    value={correction}
                    onChange={(event) =>
                      setCorrection(event.target.value as typeof correction)
                    }
                  >
                    <option value="">Auto-detect from document</option>
                    {Object.entries(documentTypes)
                      .filter(([key]) => key !== "UNCERTAIN")
                      .map(([key, value]) => (
                        <option key={key} value={key}>
                          {value}
                        </option>
                      ))}
                  </select>
                </label>
              )}

              <p className="text-sm text-slate-600">
                PolicyDiff sends extracted structural headings and leading pages
                to Google Gemini to detect the Table of Contents and categorize
                policy page ranges. Review the{" "}
                <a
                  className="font-medium text-blue-700 underline"
                  href="https://ai.google.dev/gemini-api/terms"
                  target="_blank"
                  rel="noreferrer"
                >
                  Gemini API terms
                </a>{" "}
                before sharing sensitive text.
              </p>

              <label className="my-3 flex items-center gap-2.5 text-sm font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(event) => setConsent(event.target.checked)}
                />
                I authorize sending extracted document structure to Google Gemini.
              </label>

              <div className="flex flex-wrap gap-2">
                {!run ? (
                  <Button
                    disabled={!state.data.modelConfigured || !consent || busy}
                    onClick={() => void start(false)}
                  >
                    Start policy indexing
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    disabled={!state.data.modelConfigured || !consent || busy}
                    onClick={() => void start(true)}
                  >
                    <RefreshCw className="h-4 w-4" aria-hidden="true" />
                    Re-index policy categories
                  </Button>
                )}
              </div>

              {!state.data.modelConfigured && (
                <p role="status" className="mt-3 mb-0 text-xs text-amber-800">
                  Gemini credentials or the indexing model are missing on the
                  server.
                </p>
              )}
            </section>
          )}
        </div>

        {state.data.canStart && (
          <PolicyReaderPreview
            documentId={id}
            totalDocumentPages={pageCount}
            category={selectedCategory}
            targetPage={targetPage}
            onClearCategory={() => {
              setSelectedId(null);
              setTargetPage(null);
            }}
          />
        )}
      </div>
    </>
  );
}

export default function ReviewPage() {
  return (
    <Suspense fallback={<p role="status">Loading policy index…</p>}>
      <ReviewWorkspace />
    </Suspense>
  );
}
