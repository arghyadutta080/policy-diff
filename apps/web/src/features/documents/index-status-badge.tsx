"use client";

import {
  isPolicyIndexActive,
  policyIndexStage,
  policyIndexTone,
} from "@/features/documents/policy-index-labels";

function normalizeStage(value: string) {
  if (value === "QUEUED") return "QUEUE";
  if (value === "RUNNING") return "CATEGORIZING_POLICIES";
  if (value === "FAILED") return "INDEX_FAILED";
  return value;
}

/**
 * Shared badge for PolicyIndexRun statuses (Vault/Dashboard) and job stages (Activity/Review).
 */
export function IndexStatusBadge({
  value,
  active,
}: {
  value: string;
  active?: boolean;
}) {
  const stage = normalizeStage(value);
  const running = active ?? isPolicyIndexActive(value);

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${policyIndexTone(
        stage,
      )}`}
    >
      {running && (
        <span
          className="h-1.5 w-1.5 rounded-full bg-blue-600 animate-pulse"
          aria-hidden="true"
        />
      )}
      {policyIndexStage(stage)}
    </span>
  );
}
