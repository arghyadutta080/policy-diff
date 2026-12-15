"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, CheckCircle2, Clock, FileText, FolderLock } from "lucide-react";
import type { ProcessingSummary, SourceDocumentSummary } from "@policydiff/contracts";
import { useAuth } from "@/features/auth/store";
import {
  StatusBadge,
  formatDateTime,
  formatFileSize,
} from "@/features/documents/status";
import { SemanticStatusBadge } from "@/features/documents/semantic-badge";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";

export default function Dashboard() {
  const user = useAuth((s) => s.user);
  const files = useQuery({
    queryKey: ["files", 0],
    queryFn: () =>
      api<{ files: SourceDocumentSummary[]; maxFileBytes: number }>("/files?offset=0"),
  });
  const jobs = useQuery({
    queryKey: ["activity", 0],
    queryFn: () => api<{ jobs: ProcessingSummary[] }>("/jobs?offset=0"),
  });

  const docs = files.data?.files ?? [];
  const extractedCount = docs.filter((d) =>
    ["EXTRACTED", "NEEDS_REVIEW", "DUPLICATE"].includes(d.status),
  ).length;
  const activeCount = (jobs.data?.jobs ?? []).filter((j) =>
    ["QUEUED", "RUNNING"].includes(j.status),
  ).length;
  const recentDocs = docs.slice(0, 5);

  return (
    <>
      <span className="eyebrow">Workspace overview</span>
      <h1>Welcome{user ? `, ${user.name}` : ""}.</h1>
      <p>
        Manage your private policy PDFs, monitor background extraction, and
        review AI-organized policy sections and pending amendments.
      </p>

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <section className="card">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-semibold uppercase tracking-wide">
              Stored PDFs
            </span>
            <FileText className="h-4 w-4 text-blue-700" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold text-slate-900 mb-0">
            {files.isPending ? "—" : docs.length}
          </p>
        </section>

        <section className="card">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-semibold uppercase tracking-wide">
              Extracted & ready
            </span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold text-slate-900 mb-0">
            {files.isPending ? "—" : extractedCount}
          </p>
        </section>

        <section className="card">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-semibold uppercase tracking-wide">
              Active jobs
            </span>
            <Clock className="h-4 w-4 text-blue-700" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold text-slate-900 mb-0">
            {files.isPending || jobs.isPending ? "—" : activeCount}
          </p>
        </section>
      </div>

      <section className="card mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="mb-1">Your private policy vault</h2>
          <p>
            Upload PDFs directly to encrypted private storage, track extraction
            in the background, and inspect extracted blocks against original
            pages.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link href="/vault">
              <FolderLock className="h-4 w-4" aria-hidden="true" />
              Open policy vault
            </Link>
          </Button>
          <Button variant="outline" asChild>
            <Link href="/activity">
              View activity <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
        </div>
      </section>

      <section className="card">
        <div className="flex items-center justify-between mb-3">
          <h2 className="mb-0">Recent documents</h2>
          <Link className="text-sm font-medium text-blue-700 hover:underline" href="/vault">
            See all
          </Link>
        </div>
        {files.isPending ? (
          <p role="status">Loading recent documents…</p>
        ) : files.error ? (
          <p role="alert">{files.error.message}</p>
        ) : recentDocs.length === 0 ? (
          <p>No documents uploaded yet. Head to your policy vault to upload a PDF.</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {recentDocs.map((doc) => (
              <li
                key={doc.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3"
              >
                <div className="min-w-0">
                  <Link
                    className="font-semibold text-slate-900 hover:text-blue-700 hover:underline"
                    href={`/documents/${doc.id}${["EXTRACTED", "NEEDS_REVIEW"].includes(doc.status) ? "/review" : ""}`}
                  >
                    {doc.name}
                  </Link>
                  <p className="text-xs text-slate-500 mb-0">
                    {formatFileSize(doc.sizeBytes)} · {formatDateTime(doc.createdAt)}
                    {doc.pageCount ? ` · ${doc.pageCount} pages` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={doc.status} />
                  {doc.semanticStatus && (
                    <SemanticStatusBadge value={doc.semanticStatus} />
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
