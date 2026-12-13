import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { z } from "zod";

// src/config and bundled dist both resolve ../../.env or ../.env relative to apps/api.
config({
  path: fileURLToPath(
    new URL(
      import.meta.url.includes("/src/") ? "../../.env" : "../.env",
      import.meta.url,
    ),
  ),
  quiet: true,
});

const optionalString = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().optional(),
);

const normalizedOrigin = z
  .url()
  .transform((value) => value.replace(/\/+$/, ""));

export const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  WEB_ORIGIN: normalizedOrigin,
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32),
  GOOGLE_CLIENT_ID: z.string().min(1),
  SESSION_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(60)
    .max(86400)
    .default(28800),
  UPSTASH_REDIS_REST_URL: z.url(),
  UPSTASH_REDIS_REST_TOKEN: z.string().min(1),
  GEMINI_API_KEY: optionalString,
  GEMINI_MODEL_SEGMENTATION: optionalString,
  GEMINI_MODEL_COMPARISON: optionalString,
  GEMINI_MODEL_RULES: optionalString,
  GEMINI_MODEL_SUMMARY: optionalString,
  GEMINI_MODEL_ASSISTANT: optionalString,
  GEMINI_EMBEDDING_MODEL: optionalString,
  GEMINI_EMBEDDING_DIMENSIONS: z.coerce
    .number()
    .int()
    .min(1)
    .max(3072)
    .default(768),
  AI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(30000),
  SUPABASE_URL: optionalString,
  SUPABASE_SERVICE_ROLE_KEY: optionalString,
  SUPABASE_STORAGE_BUCKET: optionalString,
});

export type Env = z.infer<typeof envSchema>;

export function readEnv(): Env {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    throw new Error(
      `Invalid environment keys: ${result.error.issues.map((i) => i.path.join(".")).join(", ")}`,
    );
  }
  return result.data;
}
