"use client";

import {
  isSemanticActive,
  semanticStage,
  semanticTone,
} from "@/features/documents/semantic-labels";

function normalizeStage(value: string) {
  if (value === "QUEUED") return "QUEUE";
  if (value === "RUNNING") return "SEGMENTING";
  if (value === "FAILED") return "SEMANTIC_FAILED";
  return value;
}

/**
 * Shared badge for semantic run statuses (Vault/Dashboard) and job stages (Activity/Review).
 */
export function SemanticStatusBadge({
  value,
  active,
}: {
  value: string;
  active?: boolean;
}) {
  const stage = normalizeStage(value);
  const running = active ?? isSemanticActive(value);

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${semanticTone(
        stage,
      )}`}
    >
      {running && (
        <span
          className="h-1.5 w-1.5 rounded-full bg-blue-600 animate-pulse"
          aria-hidden="true"
        />
      )}
      {semanticStage(stage)}
    </span>
  );
}
