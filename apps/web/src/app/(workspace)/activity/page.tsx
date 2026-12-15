"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { History, Info } from "lucide-react";
import type { ProcessingSummary } from "@policydiff/contracts";
import { Button } from "@/components/ui/button";
import {
  StatusBadge,
  formatDateTime,
} from "@/features/documents/status";
import { api } from "@/lib/api";
import { IndexStatusBadge } from "@/features/documents/index-status-badge";

type ActivityJob = ProcessingSummary & {
  extraction: {
    document: {
      originalName: string;
      createdAt: string;
      upload: { finalizedAt: string | null } | null;
    };
  };
};

export default function ActivityPage() {
  const [offset, setOffset] = useState(0);

  const activity = useQuery({
    queryKey: ["activity", offset],
    queryFn: () => api<{ jobs: ActivityJob[] }>(`/jobs?offset=${offset}`),
    refetchInterval: (query) => {
      if (query.state.error) return 15_000;
      const hasRunning = query.state.data?.jobs.some((job) =>
        ["QUEUED", "RUNNING"].includes(job.status),
      );
      return hasRunning ? 2500 : false;
    },
  });

  const hasActive =
    activity.data?.jobs.some((job) =>
      ["QUEUED", "RUNNING"].includes(job.status),
    ) ?? false;

  return (
    <>
      <span className="eyebrow">Background processing</span>
      <h1>Processing activity</h1>
      <p>
        Follow PDF extraction and policy organization, including work awaiting review.
      </p>

      {hasActive && (
        <div className="notice mt-0 mb-6 flex items-start gap-2.5" role="status">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
          <span>
            Active extraction and AI organization jobs are checkpointed in
            PostgreSQL and BullMQ. Reloading or closing this tab will not cancel
            running jobs.
          </span>
        </div>
      )}

      {activity.isPending && <p role="status">Loading history…</p>}
      {activity.error && <p role="alert">{activity.error.message}</p>}
      {activity.data && !activity.data.jobs.length && (
        <div className="card empty">
          <History aria-hidden="true" />
          <p className="mb-0">No processing activity recorded yet.</p>
        </div>
      )}

      <ul className="space-y-3">
        {activity.data?.jobs.map((job) => {
          const running = ["QUEUED", "RUNNING"].includes(job.status);
          const pct =
            job.totalUnits && job.totalUnits > 0
              ? Math.min(
                  100,
                  Math.round((job.completedUnits / job.totalUnits) * 100),
                )
              : null;
          return (
            <li className="card" key={job.id}>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <Link
                    className="font-semibold text-slate-900 hover:text-blue-700 hover:underline truncate"
                    href={`/documents/${job.documentId}${job.kind === "POLICY_INDEX" ? "/review" : ""}`}
                  >
                    {job.extraction.document.originalName}
                  </Link>
                  <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                    {job.kind === "POLICY_INDEX"
                      ? "Policy indexing"
                      : "PDF extraction"}
                  </span>
                </div>
                {job.kind === "POLICY_INDEX" ? (
                  <IndexStatusBadge value={job.stage} active={running} />
                ) : (
                  <StatusBadge
                    status={job.completedAt ? job.stage : job.status}
                  />
                )}
              </div>

              {running && pct !== null && (
                <div className="mb-3 h-1.5 w-full max-w-sm overflow-hidden rounded-full bg-slate-200">
                  <div
                    className="h-full bg-blue-600 transition-all duration-300"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              )}

              <div className="grid gap-1 text-xs text-slate-600 sm:grid-cols-2">
                <p className="mb-0">
                  Uploaded:{" "}
                  {formatDateTime(
                    job.extraction.document.upload?.finalizedAt ??
                      job.extraction.document.createdAt,
                  )}
                </p>
                <p className="mb-0">Queued: {formatDateTime(job.createdAt)}</p>
                {job.startedAt && (
                  <p className="mb-0">
                    Started: {formatDateTime(job.startedAt)}
                  </p>
                )}
                {job.completedAt && (
                  <p className="mb-0">
                    Finished: {formatDateTime(job.completedAt)}
                  </p>
                )}
                {job.totalUnits !== null && (
                  <p className="mb-0">
                    Progress: {job.completedUnits} / {job.totalUnits}{" "}
                    {job.kind === "POLICY_INDEX" ? "steps" : "pages"}
                  </p>
                )}
                {job.attemptCount > 1 && (
                  <p className="mb-0">Attempts: {job.attemptCount}</p>
                )}
              </div>

              {job.errorMessage && (
                <p role="alert" className="mt-3 mb-0">
                  {job.errorMessage}
                </p>
              )}
            </li>
          );
        })}
      </ul>

      <div className="mt-4 flex gap-2">
        {offset > 0 && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setOffset(Math.max(0, offset - 25))}
          >
            Previous
          </Button>
        )}
        {activity.data?.jobs.length === 25 && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setOffset(offset + 25)}
          >
            Next
          </Button>
        )}
      </div>
    </>
  );
}
