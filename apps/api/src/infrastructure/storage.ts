import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import type { Env } from "../config/env.js";
import { HttpError } from "../lib/http-error.js";

const uuidSchema = z.uuid();

/**
 * Strip directory segments and unsafe characters so uploaded names cannot
 * traverse object prefixes or produce empty/dot-only storage keys.
 */
export function sanitizePdfFilename(rawName: string): string {
  const base = path.posix.basename(rawName.replace(/\\/g, "/")).trim();
  const cleaned = base
    .replace(/[^a-zA-Z0-9._ -]/g, "_")
    .replace(/^\.+/, "")
    .trim();

  if (!cleaned) {
    return "document.pdf";
  }
  const truncated = cleaned.slice(0, 120);
  return truncated.toLowerCase().endsWith(".pdf")
    ? truncated
    : `${truncated}.pdf`;
}

export function isStorageConfigured(env: Env): boolean {
  return Boolean(
    env.SUPABASE_URL &&
      env.SUPABASE_SERVICE_ROLE_KEY &&
      env.SUPABASE_STORAGE_BUCKET,
  );
}

export function storageAdapter(env: Env) {
  if (!isStorageConfigured(env)) {
    throw new HttpError(
      503,
      "STORAGE_NOT_CONFIGURED",
      "Supabase private storage is not configured.",
    );
  }

  const bucketName = env.SUPABASE_STORAGE_BUCKET!;
  const client = createClient(env.SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const bucket = client.storage.from(bucketName);

  function scopedKey(workspaceId: string, objectId: string) {
    return `${uuidSchema.parse(workspaceId)}/${uuidSchema.parse(objectId)}`;
  }

  function unwrap<T>(result: { data: T; error: { message?: string } | null }) {
    if (result.error) {
      throw new HttpError(
        502,
        "STORAGE_OPERATION_FAILED",
        "Private file storage request failed.",
      );
    }
    return result.data;
  }

  // Every caller must pass a server-authorized workspace ID from the session.
  return {
    newObjectId: () => randomUUID(),

    async assertPrivate() {
      const data = unwrap(await client.storage.getBucket(bucketName));
      if (!data || data.public) {
        throw new HttpError(
          503,
          "BUCKET_MUST_BE_PRIVATE",
          "Configured storage bucket must be private.",
        );
      }
    },

    async uploadPdf(workspaceId: string, originalName: string, bytes: Buffer) {
      const safeWorkspaceId = uuidSchema.parse(workspaceId);
      const safeName = sanitizePdfFilename(originalName);
      const objectKey = `${safeWorkspaceId}/${randomUUID()}_${safeName}`;
      unwrap(
        await bucket.upload(objectKey, bytes, {
          contentType: "application/pdf",
          upsert: false,
        }),
      );
      return { objectKey, safeName };
    },

    async removeObject(objectKey: string) {
      unwrap(await bucket.remove([objectKey]));
    },

    async signedUpload(workspaceId: string, objectId: string) {
      return unwrap(
        await bucket.createSignedUploadUrl(scopedKey(workspaceId, objectId), {
          upsert: false,
        }),
      );
    },

    async retrieve(workspaceId: string, objectId: string) {
      return unwrap(await bucket.download(scopedKey(workspaceId, objectId)));
    },

    async metadata(workspaceId: string, objectId: string) {
      return unwrap(await bucket.info(scopedKey(workspaceId, objectId)));
    },

    async remove(workspaceId: string, objectId: string) {
      return unwrap(await bucket.remove([scopedKey(workspaceId, objectId)]));
    },
  };
}

export type StorageAdapter = ReturnType<typeof storageAdapter>;
