"use client";

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Clock,
  Info,
  Loader2,
  SkipForward,
  XCircle,
} from "lucide-react";
import type { DocumentType } from "@policydiff/contracts";
import { Button } from "@/components/ui/button";
import { documentTypes } from "@/features/documents/semantic-labels";

export type SemanticJobProgress = {
  id: string;
  stage: string;
  status: string;
  completedUnits: number;
  totalUnits: number | null;
  attemptCount: number;
  maxAttempts: number;
  startedAt: string | null;
  updatedAt: string;
  errorMessage: string | null;
};

type StepState = "done" | "active" | "pending" | "skipped";

type PipelineStep = {
  id: string;
  title: string;
  detail: string;
  state: StepState;
};

const STAGE_ORDER: Record<string, number> = {
  QUEUE: 0,
  PREPARING_INPUT: 1,
  CLASSIFYING_DOCUMENT: 2,
  SEMANTIC_RETRY_WAIT: 2,
  DETECTING_INDEX: 3,
  ROUTING_DOCUMENT: 3,
  CATEGORIZING_POLICIES: 4,
  SEGMENTING: 4,
  BUILDING_PREVIEW: 5,
  AWAITING_REVIEW: 6,
};

function formatDuration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function liveHeadline(
  stage: string,
  decision: DocumentType | null,
  attemptCount: number,
  maxAttempts: number,
) {
  switch (stage) {
    case "QUEUE":
      return "Waiting for a background worker to claim this indexing run.";
    case "PREPARING_INPUT":
      return "Scanning published PDF pages, filtering repeating headers, and collecting headings.";
    case "CLASSIFYING_DOCUMENT":
      return "Inspecting leading pages with LangChain + Gemini to identify policy type & Table of Contents.";
    case "SEMANTIC_RETRY_WAIT":
      return `Waiting to retry attempt ${Math.min(maxAttempts, attemptCount + 1)} of ${maxAttempts}; saved checkpoints remain intact.`;
    case "DETECTING_INDEX":
      return "Verifying Table of Contents page offsets against extracted PDF pages.";
    case "CATEGORIZING_POLICIES":
      return `Grouping ${decision ? documentTypes[decision].toLowerCase() : "document"} sections into clean policy categories with page boundaries.`;
    case "BUILDING_PREVIEW":
      return "Computing bounded page ranges and sub-headings for fast policy review.";
    default:
      return "Indexing document policies in the background.";
  }
}

function buildSteps(
  job: SemanticJobProgress,
  prepared: boolean,
  decision: DocumentType | null,
): PipelineStep[] {
  const order = STAGE_ORDER[job.stage] ?? 0;
  const skipsCategorize = Boolean(decision && decision !== "POLICY_BUNDLE");

  const stepState = (stepOrder: number): StepState => {
    if (order > stepOrder) return "done";
    if (order === stepOrder) return "active";
    return "pending";
  };

  return [
    {
      id: "scan",
      title: "Scan pages & headings",
      detail: prepared
        ? "Cleaned margins & collected document headings."
        : "Loading pages and heading blocks from PostgreSQL.",
      state: prepared && order >= 2 ? "done" : stepState(1),
    },
    {
      id: "classify",
      title: "Inspect type & TOC",
      detail:
        order === 2
          ? "Checking leading 10 pages for Table of Contents."
          : order > 2
            ? "Leading pages classified & TOC checked."
            : "Pending page scan.",
      state: stepState(2),
    },
    {
      id: "ground",
      title: "Verify page index",
      detail: decision
        ? `Routed as ${documentTypes[decision]}.`
        : "Matches TOC numbers or heading blocks to PDF pages.",
      state: decision && order >= 4 ? "done" : stepState(3),
    },
    {
      id: "categorize",
      title: "Group policy categories",
      detail: skipsCategorize
        ? `Skipped for ${documentTypes[decision!]}.`
        : order === 4
          ? "Organizing policies with start & end pages."
          : order > 4
            ? "Categories and page ranges ready."
            : "Groups bundle policies concisely.",
      state: skipsCategorize ? "skipped" : stepState(4),
    },
    {
      id: "build",
      title: "Prepare reader",
      detail:
        order === 5
          ? "Finalizing page bounds and sub-headings."
          : "Opens the category-bounded PDF reader.",
      state: stepState(5),
    },
  ];
}

export function SemanticProgress({
  job,
  prepared,
  decision,
  busy,
  onCancel,
}: {
  job: SemanticJobProgress;
  prepared: boolean;
  decision: DocumentType | null;
  busy: boolean;
  onCancel: () => void;
}) {
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    const update = () => setNow(Date.now());
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, []);

  const startedMs = job.startedAt ? Date.parse(job.startedAt) : null;
  const elapsed =
    now !== null && startedMs && !Number.isNaN(startedMs)
      ? formatDuration(now - startedMs)
      : "—";

  const order = STAGE_ORDER[job.stage] ?? 0;
  const progressPercent = Math.min(100, Math.round((order / 5) * 100));
  const steps = buildSteps(job, prepared, decision);
  const retrying =
    job.stage === "SEMANTIC_RETRY_WAIT" || job.attemptCount > 1;

  return (
    <div className="mt-4 rounded-xl border border-blue-200 bg-slate-50/70 p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-700">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-white px-2.5 py-0.5 text-blue-800">
            <span
              className="h-1.5 w-1.5 rounded-full bg-blue-600 animate-pulse"
              aria-hidden="true"
            />
            Live updates every 2s
          </span>
          <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-slate-600">
            <Clock className="h-3 w-3" aria-hidden="true" />
            Elapsed {elapsed}
          </span>
          {retrying && (
            <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-amber-900">
              Attempt {Math.max(1, job.attemptCount)} of {job.maxAttempts}
            </span>
          )}
        </div>

        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={onCancel}
        >
          <XCircle className="h-4 w-4" aria-hidden="true" />
          Cancel indexing
        </Button>
      </div>

      <div role="status" className="space-y-1.5">
        <p className="mb-0 text-sm font-semibold text-slate-900">
          {liveHeadline(job.stage, decision, job.attemptCount, job.maxAttempts)}
        </p>
        <div className="flex items-center gap-3">
          <div className="h-2 flex-1 max-w-md overflow-hidden rounded-full bg-slate-200">
            <div
              className="h-full bg-blue-600 transition-all duration-300"
              style={{ width: `${Math.max(8, progressPercent)}%` }}
            />
          </div>
          <span className="text-xs font-semibold tabular-nums text-slate-600">
            {progressPercent}%
          </span>
        </div>
      </div>

      <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        {steps.map((step) => (
          <li
            key={step.id}
            className={`rounded-lg border p-2.5 text-xs transition-colors ${
              step.state === "active"
                ? "border-blue-300 bg-white shadow-xs"
                : step.state === "done"
                  ? "border-emerald-200 bg-emerald-50/50"
                  : "border-slate-200 bg-white/60 text-slate-500"
            }`}
          >
            <div className="flex items-center gap-1.5 font-semibold text-slate-900">
              {step.state === "done" && (
                <CheckCircle2
                  className="h-3.5 w-3.5 shrink-0 text-emerald-600"
                  aria-hidden="true"
                />
              )}
              {step.state === "active" && (
                <Loader2
                  className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-600"
                  aria-hidden="true"
                />
              )}
              {step.state === "skipped" && (
                <SkipForward
                  className="h-3.5 w-3.5 shrink-0 text-slate-400"
                  aria-hidden="true"
                />
              )}
              {step.state === "pending" && (
                <span
                  className="h-2 w-2 mx-0.5 shrink-0 rounded-full bg-slate-300"
                  aria-hidden="true"
                />
              )}
              <span className="truncate">{step.title}</span>
            </div>
            <p className="mt-1 mb-0 text-[11px] leading-snug text-slate-600">
              {step.detail}
            </p>
          </li>
        ))}
      </ol>

      <div className="notice my-0 flex items-start gap-2" role="status">
        <Info
          className="mt-0.5 h-4 w-4 shrink-0 text-blue-700"
          aria-hidden="true"
        />
        <span>
          Indexing checkpoints are persisted in PostgreSQL. You can reload or
          leave this page without interrupting processing — returning resumes
          live progress automatically.
        </span>
      </div>
    </div>
  );
}
