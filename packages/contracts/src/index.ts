import { z } from "zod";
export * from "./policy-index";

export const googleCredentialSchema = z
  .object({ credential: z.string().min(1).max(10000) })
  .strict();

export const profileUpdateSchema = z
  .object({ name: z.string().trim().min(1).max(100) })
  .strict();

export const uploadRequestSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(5)
      .max(160)
      .regex(/\.pdf$/i),
    sizeBytes: z.number().int().positive().max(26_214_400),
    mimeType: z.literal("application/pdf"),
  })
  .strict();

export const documentIdSchema = z.uuid();
export const pageNumberSchema = z.coerce.number().int().min(1).max(200);
export const pageOffsetSchema = z.coerce.number().int().min(0).max(100_000);
export type UploadAuthorization = {
  id: string;
  url: string;
  expiresAt: string;
};
export const activeDocumentStatuses = [
  "QUEUED",
  "VALIDATING",
  "EXTRACTING",
  "FINALIZING",
];
export type Point = [number, number];
export type SourceItem = {
  id: number;
  text: string;
  start: number;
  end: number;
  quad: Point[] | null;
  transform: number[];
  font: string;
  height: number;
  eol: boolean;
};
export type SourceBlock = {
  id: string;
  readingOrder: number;
  blockType: string;
  originalText: string;
  headingLevel: number | null;
  items: SourceItem[];
};
export type OutlineItem = {
  blockId: string;
  pageNumber: number;
  readingOrder: number;
  title: string;
  levelCandidate: number;
};
export type ProcessingSummary = {
  kind: string;
  id: string;
  documentId: string;
  status: string;
  stage: string;
  completedUnits: number;
  totalUnits: number | null;
  attemptCount: number;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  cancellationRequestedAt: string | null;
};

export const userSchema = z.object({
  id: z.string(),
  email: z.email(),
  name: z.string(),
  avatarUrl: z.string().nullable(),
});

export type UserProfile = z.infer<typeof userSchema>;

export interface Workspace {
  id: string;
  name: string;
  ownerUserId: string;
}

export interface SourceDocumentSummary {
  indexingStatus?: string | null;
  reextracting?: boolean;
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  status: string;
  pageCount: number | null;
  duplicateOfId: string | null;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    requestId: string;
    details?: unknown;
  };
}
