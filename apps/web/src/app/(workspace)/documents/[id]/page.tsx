"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Eye,
  FileSearch,
  Info,
  Layers,
  RefreshCw,
  RotateCcw,
  Trash2,
  XCircle,
} from "lucide-react";
import type {
  OutlineItem,
  ProcessingSummary,
  SourceBlock,
  SourceDocumentSummary,
} from "@policydiff/contracts";
import { Button } from "@/components/ui/button";
import { PdfViewer } from "@/features/documents/pdf-viewer";
import {
  StatusBadge,
  documentLabel,
  formatDateTime,
  formatFileSize,
  isActive,
} from "@/features/documents/status";
import { api } from "@/lib/api";

function DocumentWorkspace() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();

  const initialPage = Math.max(1, Number(searchParams.get("page")) || 1);
  const initialPreview = searchParams.get("preview") === "1";

  const [page, setPage] = useState(initialPage);
  const [offset, setOffset] = useState(0);
  const [count, setCount] = useState(0);
  const [zoom, setZoom] = useState<number | null>(null);
  const [preview, setPreview] = useState(initialPreview);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // Sync current page and preview state in URL so reloads preserve viewer position.
  useEffect(() => {
    const params = new URLSearchParams();
    if (preview) params.set("preview", "1");
    if (page > 1) params.set("page", String(page));
    const nextQuery = params.toString();
    const currentQuery = window.location.search.replace(/^\?/, "");
    if (nextQuery !== currentQuery) {
      router.replace(nextQuery ? `?${nextQuery}` : `/documents/${id}`, {
        scroll: false,
      });
    }
  }, [page, preview, id, router]);

  const detail = useQuery({
    queryKey: ["document", id],
    queryFn: () =>
      api<{ file: SourceDocumentSummary; job: ProcessingSummary | null }>(
        `/files/${id}`,
      ),
    refetchInterval: (query) =>
      query.state.error
        ? false
        : isActive(query.state.data?.file.status ?? "") ||
            ["QUEUED", "RUNNING"].includes(
              query.state.data?.job?.status ?? "",
            )
          ? 4000
          : false,
  });

  const jobId = detail.data?.job?.id;
  const jobStatus = detail.data?.job?.status;
  useEffect(() => {
    if (jobStatus === "COMPLETED") {
      void queryClient.invalidateQueries({ queryKey: ["extraction", id] });
      void queryClient.invalidateQueries({ queryKey: ["source-blocks", id] });
      void queryClient.invalidateQueries({ queryKey: ["files"] });
      void queryClient.invalidateQueries({ queryKey: ["semantic-review", id] });
    }
  }, [id, jobId, jobStatus, queryClient]);

  const document = detail.data?.file;
  const canPreview =
    !!document &&
    ![
      "UPLOAD_PENDING",
      "UPLOAD_FAILED",
      "DELETION_PENDING",
      "VALIDATION_FAILED",
    ].includes(document.status);
  const hasExtraction = ["EXTRACTED", "NEEDS_REVIEW", "UNSUPPORTED_SCAN"].includes(
    document?.status ?? "",
  );

  const extraction = useQuery({
    queryKey: ["extraction", id],
    queryFn: () =>
      api<{ outline: OutlineItem[]; qualityWarnings: string[] }>(
        `/files/${id}/extraction`,
      ),
    enabled: hasExtraction,
  });

  const source = useQuery({
    queryKey: ["read-url", id],
    queryFn: () =>
      api<{ url: string; expiresIn: number }>(`/files/${id}/read-url`),
    enabled: canPreview && preview,
    // Keep signed read URL stable while preview is open; drop from memory when preview unmounts.
    staleTime: 4 * 60_000,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  const blocks = useQuery({
    queryKey: ["source-blocks", id, page, offset],
    queryFn: () =>
      api<{
        blocks: SourceBlock[];
        warnings: string[];
        nextOffset: number | null;
      }>(`/files/${id}/pages/${page}?offset=${offset}`),
    enabled: hasExtraction,
  });

  const highlight =
    blocks.data?.blocks.find((block) => block.id === selected) ?? null;
  const totalPages = count || document?.pageCount || 1;

  function goTo(next: number) {
    setPage(Math.max(1, Math.min(totalPages, next)));
    setOffset(0);
    setSelected(null);
  }

  async function action(
    name: "process" | "finalize" | "retry" | "reextract" | "cancel" | "remove",
  ) {
    setBusy(true);
    setError("");
    try {
      if (name === "remove") {
        await api(`/files/${id}`, { method: "DELETE", body: "{}" });
        setPreview(false);
      } else {
        await api(`/files/${id}/${name}`, { method: "POST", body: "{}" });
      }
      await detail.refetch();
      void queryClient.invalidateQueries({ queryKey: ["files"] });
      void queryClient.invalidateQueries({ queryKey: ["activity"] });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not update the document.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (detail.isPending) {
    return <p role="status">Loading document…</p>;
  }

  if (detail.error || !document) {
    return (
      <div className="card">
        <p role="alert" className="mt-0">
          {detail.error?.message ?? "Document unavailable."}
        </p>
        <Button variant="outline" asChild>
          <Link href="/vault">Back to vault</Link>
        </Button>
      </div>
    );
  }

  const job = detail.data.job;
  const extractionRunning =
    isActive(document.status) ||
    ["QUEUED", "RUNNING"].includes(job?.status ?? "");
  const progressPercent =
    job?.totalUnits && job.totalUnits > 0
      ? Math.min(100, Math.round((job.completedUnits / job.totalUnits) * 100))
      : null;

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
        {["EXTRACTED", "NEEDS_REVIEW"].includes(document.status) && (
          <Link
            className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-700 hover:underline"
            href={`/documents/${id}/review`}
          >
            <Layers className="h-4 w-4" aria-hidden="true" />
            Policy organization & review
          </Link>
        )}
      </div>

      <section className="card mb-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3 mb-2">
              <h1 className="my-0 text-2xl sm:text-3xl break-words">
                {document.name}
              </h1>
              <StatusBadge status={document.status} />
            </div>
            <p className="text-sm text-slate-500 mb-2">
              Uploaded {formatDateTime(document.createdAt)} ·{" "}
              {formatFileSize(document.sizeBytes)}
              {document.pageCount ? ` · ${document.pageCount} pages` : ""}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {["EXTRACTED", "NEEDS_REVIEW"].includes(document.status) && (
              <Button asChild>
                <Link href={`/documents/${id}/review`}>
                  <Layers className="h-4 w-4" aria-hidden="true" />
                  Organize policies
                </Link>
              </Button>
            )}
            {document.status === "UPLOADED" && (
              <Button disabled={busy} onClick={() => void action("process")}>
                Prepare document
              </Button>
            )}
            {document.status === "UPLOAD_PENDING" && (
              <Button disabled={busy} onClick={() => void action("finalize")}>
                Verify upload
              </Button>
            )}
            {["EXTRACTION_FAILED", "CANCELLED"].includes(document.status) && (
              <Button disabled={busy} onClick={() => void action("retry")}>
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                Retry extraction
              </Button>
            )}
            {["EXTRACTED", "NEEDS_REVIEW", "UNSUPPORTED_SCAN"].includes(
              document.status,
            ) &&
              !extractionRunning && (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    if (
                      window.confirm(
                        "Re-extract the immutable PDF into a new draft? Existing published text and approved policy sections remain available while extraction runs.",
                      )
                    ) {
                      void action("reextract");
                    }
                  }}
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  Re-extract PDF
                </Button>
              )}
            {extractionRunning && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void action("cancel")}
              >
                <XCircle className="h-4 w-4" aria-hidden="true" />
                {isActive(document.status)
                  ? "Cancel processing"
                  : "Cancel re-extraction"}
              </Button>
            )}
            {canPreview && !preview && (
              <Button variant="outline" onClick={() => setPreview(true)}>
                <Eye className="h-4 w-4" aria-hidden="true" />
                Preview original
              </Button>
            )}
            {canPreview && preview && (
              <Button variant="outline" onClick={() => setPreview(false)}>
                Hide preview
              </Button>
            )}
            {document.status !== "DELETION_PENDING" && (
              <Button
                disabled={busy}
                variant="outline"
                onClick={() => {
                  if (
                    window.confirm(
                      "Remove the original PDF and all extracted/organized policy records?",
                    )
                  ) {
                    void action("remove");
                  }
                }}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                Remove document
              </Button>
            )}
          </div>
        </div>

        <div className="mt-3 space-y-2">
          <p role="status" className="text-sm font-medium text-slate-700 mb-0">
            {documentLabel(document.status)}
            {!isActive(document.status) && extractionRunning
              ? " · Re-extracting new generation in background"
              : ""}
            {job?.stage === "RETRY_WAIT" ? " · Waiting to retry" : ""}
            {job?.totalUnits
              ? ` · ${job.completedUnits} of ${job.totalUnits} pages extracted`
              : ""}
          </p>

          {extractionRunning && progressPercent !== null && (
            <div className="h-2 w-full max-w-md overflow-hidden rounded-full bg-slate-200">
              <div
                className="h-full bg-blue-600 transition-all duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          )}

          {extractionRunning && (
            <div className="notice my-2 flex items-start gap-2">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
              <span>
                Background processing is persisted in PostgreSQL. You can reload
                or leave this page and return later without losing progress.
              </span>
            </div>
          )}

          {document.status === "DELETION_PENDING" && (
            <div className="notice my-2">
              New read URLs are blocked immediately. The stored PDF and
              extracted records purge automatically once any upload token
              window expires.
            </div>
          )}

          {job?.errorMessage && <p role="alert">{job.errorMessage}</p>}
          {document.duplicateOfId && (
            <p className="text-sm mb-0">
              Identical file already processed:{" "}
              <Link
                className="font-semibold text-blue-700 underline"
                href={`/documents/${document.duplicateOfId}`}
              >
                Open the matching extraction
              </Link>
            </p>
          )}
          {error && <p role="alert">{error}</p>}
        </div>
      </section>

      {extraction.data?.qualityWarnings.length ? (
        <section className="mb-6 rounded-xl border border-amber-200 bg-amber-50 p-4">
          <div className="flex items-center gap-2 mb-2 text-amber-950 font-semibold text-sm">
            <AlertTriangle className="h-4 w-4 text-amber-700" aria-hidden="true" />
            Extraction quality notes
          </div>
          <ul className="list-disc pl-5 text-sm text-amber-900 space-y-1">
            {extraction.data.qualityWarnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </section>
      ) : null}

      <div
        className={
          canPreview && preview && hasExtraction
            ? "grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(320px,1fr)] items-start"
            : "space-y-6"
        }
      >
        {canPreview && preview && (
          <section className="card">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page <= 1}
                  onClick={() => goTo(page - 1)}
                >
                  Previous
                </Button>
                <label className="mb-0 text-xs" htmlFor="page-number">
                  Page
                </label>
                <input
                  id="page-number"
                  className="mb-0 w-16 py-1 text-center text-sm"
                  type="number"
                  value={page}
                  min={1}
                  max={totalPages}
                  onChange={(event) => {
                    if (event.target.valueAsNumber) {
                      goTo(event.target.valueAsNumber);
                    }
                  }}
                />
                <span className="text-xs text-slate-500">of {totalPages}</span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page >= totalPages}
                  onClick={() => goTo(page + 1)}
                >
                  Next
                </Button>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  aria-label="Zoom out"
                  onClick={() => setZoom(Math.max(0.3, (zoom ?? 1) - 0.25))}
                >
                  −
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  aria-label="Zoom in"
                  onClick={() => setZoom(Math.min(3, (zoom ?? 1) + 0.25))}
                >
                  +
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setZoom(null)}
                >
                  Fit width
                </Button>
              </div>
            </div>

            {source.isPending && (
              <div
                role="status"
                className="flex min-h-[520px] items-center justify-center rounded-lg border border-slate-200 bg-slate-100 text-sm text-slate-600"
              >
                Opening private PDF preview…
              </div>
            )}
            {source.error && (
              <div>
                <p role="alert">{source.error.message}</p>
                <Button variant="outline" onClick={() => void source.refetch()}>
                  Refresh preview link
                </Button>
              </div>
            )}
            {source.data && (
              <PdfViewer
                url={source.data.url}
                page={page}
                zoom={zoom}
                highlight={highlight}
                onPageCount={setCount}
                refresh={() => void source.refetch()}
              />
            )}
          </section>
        )}

        {hasExtraction && (
          <div className="space-y-6 lg:sticky lg:top-20">
            <section className="card">
              <div className="flex items-center gap-2 mb-2">
                <BookOpen className="h-4 w-4 text-blue-700" aria-hidden="true" />
                <h2 className="mb-0">Detected headings</h2>
              </div>
              <p className="text-xs text-slate-500 mb-3">
                Structural candidates from deterministic extraction. Semantic
                policy categorization arrives in Milestone 3.
              </p>
              {extraction.error && (
                <p role="alert">{extraction.error.message}</p>
              )}
              {extraction.data && extraction.data.outline.length === 0 ? (
                <p className="text-sm text-slate-500">
                  No heading candidates detected.
                </p>
              ) : (
                <ul className="max-h-56 space-y-1 overflow-auto pr-1">
                  {extraction.data?.outline.map((heading) => (
                    <li key={heading.blockId}>
                      <button
                        className={`w-full rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                          selected === heading.blockId
                            ? "bg-blue-100 font-semibold text-blue-900"
                            : "hover:bg-slate-100 text-slate-700"
                        }`}
                        type="button"
                        onClick={() => {
                          setPage(heading.pageNumber);
                          setOffset(
                            Math.floor(heading.readingOrder / 15) * 15,
                          );
                          setSelected(heading.blockId);
                          setPreview(true);
                        }}
                      >
                        <span className="font-semibold text-blue-700">
                          p.{heading.pageNumber}
                        </span>{" "}
                        · {heading.title}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="card">
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-2">
                  <FileSearch className="h-4 w-4 text-blue-700" aria-hidden="true" />
                  <h2 className="mb-0">Page {page} source blocks</h2>
                </div>
                {highlight && (
                  <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900">
                    {highlight.items.some((item) => item.quad)
                      ? "Precision: text-run"
                      : "Precision: page-only"}
                  </span>
                )}
              </div>

              {blocks.error && <p role="alert">{blocks.error.message}</p>}
              {blocks.data?.warnings.map((warning) => (
                <p
                  className="mb-2 rounded bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900"
                  key={warning}
                >
                  {warning}
                </p>
              ))}

              {blocks.data && blocks.data.blocks.length === 0 ? (
                <p className="text-sm text-slate-500">
                  No text blocks extracted on this page.
                </p>
              ) : (
                <ul className="max-h-96 space-y-1.5 overflow-auto pr-1">
                  {blocks.data?.blocks.map((block) => (
                    <li key={block.id}>
                      <button
                        aria-pressed={selected === block.id}
                        className={`w-full rounded-lg border px-3 py-2 text-left text-xs leading-relaxed transition-colors ${
                          selected === block.id
                            ? "border-amber-400 bg-amber-50 text-slate-950"
                            : "border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:bg-slate-50"
                        }`}
                        type="button"
                        onClick={() => {
                          setSelected(block.id);
                          setPreview(true);
                        }}
                      >
                        <span className="mb-1 inline-block rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                          {block.blockType.replaceAll("_", " ")}
                        </span>
                        <div className="break-words">{block.originalText}</div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <div className="mt-4 flex gap-2">
                {offset > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setOffset(Math.max(0, offset - 15));
                      setSelected(null);
                    }}
                  >
                    Previous blocks
                  </Button>
                )}
                {blocks.data?.nextOffset != null && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setOffset(offset + 15);
                      setSelected(null);
                    }}
                  >
                    More blocks
                  </Button>
                )}
              </div>
            </section>
          </div>
        )}
      </div>
    </>
  );
}

export default function DocumentPage() {
  return (
    <Suspense fallback={<p role="status">Loading document workspace…</p>}>
      <DocumentWorkspace />
    </Suspense>
  );
}
