"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import type { ProcessingSummary } from "@policydiff/contracts";
import { Button } from "@/components/ui/button";
import {
  StatusBadge,
  formatDateTime,
} from "@/features/documents/status";
import { api } from "@/lib/api";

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
      return hasRunning ? 4000 : false;
    },
  });

  return (
    <>
      <span className="eyebrow">Background processing</span>
      <h1>Processing activity</h1>
      <p>
        Durable extraction history saved to PostgreSQL. Active jobs resume and
        recover automatically across reloads.
      </p>

      {activity.isPending && <p role="status">Loading history…</p>}
      {activity.error && <p role="alert">{activity.error.message}</p>}
      {activity.data && !activity.data.jobs.length && (
        <div className="card empty">
          <History aria-hidden="true" />
          <p className="mb-0">No processing activity recorded yet.</p>
        </div>
      )}

      <ul className="space-y-3">
        {activity.data?.jobs.map((job) => (
          <li className="card" key={job.id}>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <Link
                className="font-semibold text-slate-900 hover:text-blue-700 hover:underline"
                href={`/documents/${job.documentId}`}
              >
                {job.extraction.document.originalName}
              </Link>
              <StatusBadge status={job.completedAt ? job.stage : job.status} />
            </div>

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
                <p className="mb-0">Started: {formatDateTime(job.startedAt)}</p>
              )}
              {job.completedAt && (
                <p className="mb-0">
                  Finished: {formatDateTime(job.completedAt)}
                </p>
              )}
              {job.totalUnits !== null && (
                <p className="mb-0">
                  Progress: {job.completedUnits} / {job.totalUnits} pages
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
        ))}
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
