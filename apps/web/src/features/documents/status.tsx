"use client";

import { activeDocumentStatuses } from "@policydiff/contracts";

const LABELS: Record<string, string> = {
  UPLOAD_PENDING: "Awaiting upload verification",
  UPLOAD_FAILED: "Upload verification failed",
  UPLOADED: "Ready to prepare",
  QUEUED: "Waiting for worker",
  VALIDATING: "Validating PDF",
  EXTRACTING: "Extracting pages and structure",
  FINALIZING: "Saving extraction",
  EXTRACTED: "Text extracted",
  NEEDS_REVIEW: "Extraction needs review",
  UNSUPPORTED_SCAN: "Scan requires OCR",
  DUPLICATE: "Duplicate PDF",
  CANCELLED: "Cancelled",
  DELETION_PENDING: "Removal pending",
  VALIDATION_FAILED: "PDF validation failed",
  EXTRACTION_FAILED: "Extraction failed",
};

const BADGE_STYLES: Record<string, string> = {
  EXTRACTED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  NEEDS_REVIEW: "bg-amber-50 text-amber-800 border-amber-200",
  UNSUPPORTED_SCAN: "bg-amber-50 text-amber-800 border-amber-200",
  DUPLICATE: "bg-sky-50 text-sky-800 border-sky-200",
  UPLOAD_FAILED: "bg-rose-50 text-rose-800 border-rose-200",
  VALIDATION_FAILED: "bg-rose-50 text-rose-800 border-rose-200",
  EXTRACTION_FAILED: "bg-rose-50 text-rose-800 border-rose-200",
  CANCELLED: "bg-slate-100 text-slate-700 border-slate-300",
  DELETION_PENDING: "bg-slate-100 text-slate-600 border-slate-300",
  UPLOAD_PENDING: "bg-amber-50 text-amber-800 border-amber-200",
  UPLOADED: "bg-blue-50 text-blue-800 border-blue-200",
  QUEUED: "bg-blue-50 text-blue-800 border-blue-200",
  VALIDATING: "bg-blue-50 text-blue-800 border-blue-200",
  EXTRACTING: "bg-blue-50 text-blue-800 border-blue-200",
  FINALIZING: "bg-blue-50 text-blue-800 border-blue-200",
};

export const documentLabel = (status: string): string =>
  LABELS[status] ?? status;

export function isActive(status: string): boolean {
  return activeDocumentStatuses.includes(status);
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export function StatusBadge({ status }: { status: string }) {
  const tone =
    BADGE_STYLES[status] ?? "bg-slate-100 text-slate-700 border-slate-200";
  const active = isActive(status);

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${tone}`}
    >
      {active && (
        <span
          className="h-1.5 w-1.5 rounded-full bg-blue-600 animate-pulse"
          aria-hidden="true"
        />
      )}
      {documentLabel(status)}
    </span>
  );
}
