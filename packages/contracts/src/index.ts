import { z } from "zod";

export const googleCredentialSchema = z
  .object({ credential: z.string().min(1).max(10000) })
  .strict();

export const profileUpdateSchema = z
  .object({ name: z.string().trim().min(1).max(100) })
  .strict();

export const fileUploadSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    content: z.string().min(1).max(2_800_000),
  })
  .strict();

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
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    requestId: string;
    details?: unknown;
  };
}
