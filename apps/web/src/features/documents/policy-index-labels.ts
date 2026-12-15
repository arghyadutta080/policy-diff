import type { DocumentType } from "@policydiff/contracts";

export const documentTypes: Record<DocumentType, string> = {
  POLICY_BUNDLE: "Policy bundle",
  STANDALONE_POLICY: "Standalone policy",
  CIRCULAR_OR_AMENDMENT: "Circular or amendment",
  NON_POLICY_DOCUMENT: "Non-policy document",
  UNCERTAIN: "Uncertain",
};

const labels: Record<string, string> = {
  QUEUE: "Queued for policy indexing",
  PREPARING_INPUT: "Scanning document pages",
  CLASSIFYING_DOCUMENT: "Classifying & checking TOC",
  DETECTING_INDEX: "Verifying TOC & page offsets",
  CATEGORIZING_POLICIES: "Grouping policy categories",
  BUILDING_PREVIEW: "Building page-bounded index",
  AWAITING_REVIEW: "Ready for review",
  APPROVED: "Indexed",
  PENDING_AMENDMENT_MATCH: "Pending amendment matching",
  EXCLUDED: "Kept as source document",
  INDEX_FAILED: "Indexing failed",
  INDEX_RETRY_WAIT: "Waiting to retry",
  CANCELLED: "Indexing cancelled",
};

const TONES: Record<string, string> = {
  APPROVED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  AWAITING_REVIEW: "bg-indigo-50 text-indigo-800 border-indigo-200",
  PENDING_AMENDMENT_MATCH: "bg-amber-50 text-amber-800 border-amber-200",
  EXCLUDED: "bg-slate-100 text-slate-700 border-slate-300",
  INDEX_FAILED: "bg-rose-50 text-rose-800 border-rose-200",
  FAILED: "bg-rose-50 text-rose-800 border-rose-200",
  CANCELLED: "bg-slate-100 text-slate-700 border-slate-300",
  INDEX_RETRY_WAIT: "bg-amber-50 text-amber-800 border-amber-200",
};

export function policyIndexStage(stage: string) {
  return labels[stage] ?? labels.QUEUE;
}

export function policyIndexTone(stageOrStatus: string) {
  return (
    TONES[stageOrStatus] ?? "bg-blue-50 text-blue-800 border-blue-200"
  );
}

export function isPolicyIndexActive(status?: string | null) {
  return status === "QUEUED" || status === "RUNNING";
}

export function policyIndexAction(status?: string | null) {
  switch (status) {
    case "QUEUED":
    case "RUNNING":
      return "View indexing progress";
    case "AWAITING_REVIEW":
      return "Review policy index";
    case "APPROVED":
      return "Open indexed policies";
    case "PENDING_AMENDMENT_MATCH":
      return "Open pending amendment";
    case "EXCLUDED":
      return "Review source classification";
    case "FAILED":
    case "CANCELLED":
      return "Review indexing issue";
    default:
      return "Index policies";
  }
}
