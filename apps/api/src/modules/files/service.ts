import { createHash } from "node:crypto";
import type { Env } from "../../config/env.js";
import {
  isStorageConfigured,
  storageAdapter,
} from "../../infrastructure/storage.js";
import { HttpError } from "../../lib/http-error.js";
import type { AuthRepository } from "../auth/repository.js";
import type { FilesRepository } from "./repository.js";

const MAX_PDF_BYTES = 20 * 1024 * 1024;

function validatePdfBytes(bytes: Buffer): void {
  if (bytes.length === 0 || bytes.length > MAX_PDF_BYTES) {
    throw new HttpError(
      400,
      "INVALID_PDF",
      "Choose a non-empty PDF smaller than 2 MB.",
    );
  }
  const hasHeader = bytes.subarray(0, 5).toString("ascii") === "%PDF-";
  const tailSlice = bytes
    .subarray(Math.max(0, bytes.length - 2048))
    .toString("latin1");
  const hasEof = tailSlice.includes("%%EOF");

  if (!hasHeader || !hasEof) {
    throw new HttpError(
      400,
      "INVALID_PDF",
      "The selected file is not a valid PDF document.",
    );
  }
}

export function filesService(
  authRepo: AuthRepository,
  filesRepo: FilesRepository,
  env: Env,
) {
  async function requireWorkspaceId(userId: string): Promise<string> {
    const workspace = await authRepo.workspace(userId);
    if (!workspace) {
      throw new HttpError(404, "WORKSPACE_NOT_FOUND", "Workspace unavailable.");
    }
    return workspace.id;
  }

  function requireStorage() {
    if (!isStorageConfigured(env)) {
      throw new HttpError(
        503,
        "STORAGE_NOT_CONFIGURED",
        "Add the Supabase service-role key to enable uploads.",
      );
    }
    return storageAdapter(env);
  }

  return {
    async list(userId: string) {
      const workspaceId = await requireWorkspaceId(userId);
      return filesRepo.listByWorkspace(workspaceId);
    },

    async upload(userId: string, name: string, base64Content: string) {
      const bytes = Buffer.from(base64Content, "base64");
      validatePdfBytes(bytes);

      const workspaceId = await requireWorkspaceId(userId);
      const storage = requireStorage();
      await storage.assertPrivate();

      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const { objectKey, safeName } = await storage.uploadPdf(
        workspaceId,
        name,
        bytes,
      );

      try {
        return await filesRepo.create({
          workspaceId,
          objectKey,
          originalName: safeName,
          mimeType: "application/pdf",
          sizeBytes: bytes.length,
          sha256,
        });
      } catch (error) {
        // Best-effort cleanup so failed DB persistence does not leave orphaned blobs.
        await storage.removeObject(objectKey).catch(() => {});
        throw error;
      }
    },

    async remove(userId: string, documentId: string) {
      const workspaceId = await requireWorkspaceId(userId);
      const existing = await filesRepo.findByIdInWorkspace(
        documentId,
        workspaceId,
      );
      if (!existing) {
        throw new HttpError(404, "FILE_NOT_FOUND", "Document not found.");
      }

      const storage = requireStorage();
      await storage.assertPrivate();
      await storage.removeObject(existing.objectKey);
      await filesRepo.deleteByIdInWorkspace(documentId, workspaceId);
    },
  };
}

export type FilesService = ReturnType<typeof filesService>;
