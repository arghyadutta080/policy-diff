"use client";

import { useEffect, useState, type ChangeEvent } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  FileText,
  Info,
  Trash2,
  UploadCloud,
} from "lucide-react";
import type {
  SourceDocumentSummary,
  UploadAuthorization,
} from "@policydiff/contracts";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { PolicyLibrary } from "@/features/documents/policy-library";
import { IndexStatusBadge } from "@/features/documents/index-status-badge";
import {
  isPolicyIndexActive,
  policyIndexAction,
} from "@/features/documents/policy-index-labels";
import {
  StatusBadge,
  formatDateTime,
  formatFileSize,
  isActive,
} from "@/features/documents/status";

const DISCARDABLE_STATES = new Set([
  "UPLOAD_PENDING",
  "UPLOAD_FAILED",
  "VALIDATION_FAILED",
]);

export default function VaultPage() {
  const [busy, setBusy] = useState("");
  const [busyDocId, setBusyDocId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [offset, setOffset] = useState(0);

  const files = useQuery({
    queryKey: ["files", offset],
    queryFn: () =>
      api<{ files: SourceDocumentSummary[]; maxFileBytes: number }>(
        `/files?offset=${offset}`,
      ),
    refetchInterval: (query) => {
      if (query.state.error) return 15_000;
      const hasWork = query.state.data?.files.some(
        (file) =>
          isActive(file.status) ||
          file.reextracting ||
          file.status === "DELETION_PENDING" ||
          isPolicyIndexActive(file.indexingStatus),
      );
      return hasWork ? 4000 : false;
    },
  });

  // Warn user before reloading/closing tab while a browser-to-storage transfer is in flight.
  useEffect(() => {
    if (!busy) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [busy]);

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !files.data) return;

    setError("");
    setMessage("");

    if (
      !file.name.toLowerCase().endsWith(".pdf") ||
      file.size <= 0 ||
      file.size > files.data.maxFileBytes
    ) {
      setError(
        `Choose a non-empty .pdf file up to ${formatFileSize(files.data.maxFileBytes)}.`,
      );
      return;
    }

    setBusy("Requesting private upload authorization");
    try {
      const signed = await api<UploadAuthorization>("/files/uploads", {
        method: "POST",
        body: JSON.stringify({
          name: file.name,
          sizeBytes: file.size,
          mimeType: "application/pdf",
        }),
      });

      setBusy("Uploading PDF directly to private storage");
      const response = await fetch(signed.url, {
        method: "PUT",
        body: file,
        credentials: "omit",
        redirect: "error",
        headers: { "Content-Type": "application/pdf", "x-upsert": "false" },
        signal: AbortSignal.timeout(300_000),
      });
      if (!response.ok) {
        throw new Error(
          "Storage rejected the upload. Check the PDF or try selecting it again.",
        );
      }

      setBusy("Verifying upload and queueing extraction");
      await api(`/files/${signed.id}/finalize`, {
        method: "POST",
        body: "{}",
      });
      setOffset(0);
      setMessage(
        "PDF uploaded and queued. Extraction runs in the background—you can safely reload or leave this page.",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setBusy("");
      void files.refetch();
    }
  }

  async function handleAction(
    file: SourceDocumentSummary,
    action: "process" | "finalize" | "retry",
  ) {
    setError("");
    setMessage("");
    setBusyDocId(file.id);
    try {
      await api(`/files/${file.id}/${action}`, { method: "POST", body: "{}" });
      setMessage(
        "Document queued. Background extraction persists across browser reloads.",
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not queue document.",
      );
    } finally {
      setBusyDocId(null);
      void files.refetch();
    }
  }

  async function handleDiscard(file: SourceDocumentSummary) {
    setError("");
    setMessage("");
    setBusyDocId(file.id);
    try {
      await api(`/files/${file.id}`, { method: "DELETE", body: "{}" });
      setMessage(
        "Document marked for removal. Storage and records purge automatically once any upload authorization expires.",
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not remove document.",
      );
    } finally {
      setBusyDocId(null);
      void files.refetch();
    }
  }

  const hasActiveJobs =
    files.data?.files.some(
      (file) =>
        isActive(file.status) ||
        file.reextracting ||
        isPolicyIndexActive(file.indexingStatus),
    ) ?? false;

  return (
    <>
      <span className="eyebrow">Personal workspace</span>
      <h1>My policy vault</h1>
      <p>
        Your private, organized library of documents, indexed policy categories,
        and source PDFs.
      </p>
      <PolicyLibrary />

      <section className="card mb-6">
        <div className="flex items-center gap-2 mb-2">
          <UploadCloud className="h-5 w-5 text-blue-700" aria-hidden="true" />
          <h2 className="mb-0">Upload a policy PDF</h2>
        </div>
        <label htmlFor="pdf">
          Select PDF file
          {files.data
            ? ` (PDF only, up to ${(files.data.maxFileBytes / 1048576).toFixed(0)} MiB)`
            : ""}
        </label>
        <input
          id="pdf"
          type="file"
          accept=".pdf,application/pdf"
          disabled={!!busy || !files.data}
          onChange={(event) => void upload(event)}
          className="cursor-pointer file:mr-3 file:rounded-md file:border-0 file:bg-blue-50 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-blue-700 hover:file:bg-blue-100"
        />
        <p className="text-xs text-slate-500">
          Your original PDF is preserved unchanged. Once verified, background
          extraction continues even if you reload or leave the page.
        </p>

        {busy && (
          <div
            role="status"
            className="mt-3 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-semibold text-amber-950 mb-0.5">{busy}…</p>
              <p className="text-xs text-amber-800 mb-0">
                Keep this tab open until upload verification finishes. Reloading
                or closing during binary transfer will interrupt the upload.
              </p>
            </div>
          </div>
        )}

        {message && (
          <p
            role="status"
            className="mt-3 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm font-medium text-blue-900 mb-0"
          >
            {message}
          </p>
        )}
        {error && <p role="alert">{error}</p>}
      </section>

      {hasActiveJobs && (
        <div className="notice mt-0 mb-6 flex items-start gap-2.5" role="status">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
          <span>
            Background extraction and policy organization run in PostgreSQL and
            BullMQ. You can safely reload or navigate away and check progress
            anytime from Vault or Activity.
          </span>
        </div>
      )}

      <section className="card">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h2 className="mb-0">Your documents</h2>
          <Link
            href="/activity"
            className="text-sm font-medium text-blue-700 hover:underline"
          >
            View processing history
          </Link>
        </div>

        {files.isPending && <p role="status">Loading documents…</p>}
        {files.error && (
          <div>
            <p role="alert">{files.error.message}</p>
            <Button variant="outline" onClick={() => void files.refetch()}>
              Retry
            </Button>
          </div>
        )}

        {files.data && files.data.files.length === 0 && (
          <div className="empty">
            <FileText aria-hidden="true" />
            <p className="mb-0">
              No PDFs on this page yet. Upload your first policy above.
            </p>
          </div>
        )}

        <ul className="divide-y divide-slate-200">
          {files.data?.files.map((file) => {
            const rowBusy = !!busy || busyDocId === file.id;
            return (
              <li
                key={file.id}
                className="flex flex-wrap items-center justify-between gap-4 py-4"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2.5 mb-1">
                    <Link
                      className="font-semibold text-slate-900 hover:text-blue-700 hover:underline truncate"
                      href={`/documents/${file.id}${["EXTRACTED", "NEEDS_REVIEW"].includes(file.status) ? "/review" : ""}`}
                    >
                      {file.name}
                    </Link>
                    <StatusBadge status={file.status} />
                    {file.reextracting && (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-800">
                        <span
                          className="h-1.5 w-1.5 rounded-full bg-blue-600 animate-pulse"
                          aria-hidden="true"
                        />
                        Re-extracting PDF
                      </span>
                    )}
                    {file.indexingStatus && (
                      <IndexStatusBadge value={file.indexingStatus} />
                    )}
                  </div>
                  <p className="mb-0 text-xs text-slate-500">
                    {formatFileSize(file.sizeBytes)} · Uploaded{" "}
                    {formatDateTime(file.createdAt)}
                    {file.pageCount ? ` · ${file.pageCount} pages` : ""}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {file.status === "UPLOADED" && (
                    <Button
                      size="sm"
                      disabled={rowBusy}
                      onClick={() => void handleAction(file, "process")}
                    >
                      Prepare document
                    </Button>
                  )}

                  {file.status === "UPLOAD_PENDING" && (
                    <Button
                      size="sm"
                      disabled={rowBusy}
                      onClick={() => void handleAction(file, "finalize")}
                    >
                      Verify upload
                    </Button>
                  )}

                  {(file.status === "EXTRACTION_FAILED" ||
                    file.status === "CANCELLED") && (
                    <Button
                      size="sm"
                      disabled={rowBusy}
                      onClick={() => void handleAction(file, "retry")}
                    >
                      Retry
                    </Button>
                  )}

                  {isActive(file.status) && (
                    <Button size="sm" variant="outline" asChild>
                      <Link href={`/documents/${file.id}`}>View progress</Link>
                    </Button>
                  )}

                    {["EXTRACTED", "NEEDS_REVIEW"].includes(file.status) && (
                      <Button size="sm" asChild><Link href={`/documents/${file.id}/review`}>
                        {policyIndexAction(file.indexingStatus)}
                      </Link></Button>
                    )}
                    {["UNSUPPORTED_SCAN", "DUPLICATE"].includes(
                    file.status,
                  ) && (
                    <Button size="sm" variant="outline" asChild>
                      <Link href={`/documents/${file.id}`}>Open document</Link>
                    </Button>
                  )}

                  {DISCARDABLE_STATES.has(file.status) && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={rowBusy}
                      aria-label={`Discard ${file.name}`}
                      onClick={() => void handleDiscard(file)}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Discard
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>

        <div className="mt-4 flex gap-2">
          {offset > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setOffset(Math.max(0, offset - 25))}
            >
              Previous
            </Button>
          )}
          {files.data?.files.length === 25 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setOffset(offset + 25)}
            >
              Next
            </Button>
          )}
        </div>
      </section>
    </>
  );
}
