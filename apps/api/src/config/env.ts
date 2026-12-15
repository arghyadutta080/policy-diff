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
  APP_MODE: z.enum(["combined", "api", "worker"]).default("combined"),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }).refine(value => {
    const url = new URL(value);
    return url.protocol === "rediss:" || ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  }, "Use TLS for remote Redis"),
  QUEUE_PREFIX: z.string().regex(/^[a-zA-Z0-9_-]+$/).default("policydiff-dev"),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(2).default(1),
  JOB_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(5).default(3),
  JOB_BACKOFF_MS: z.coerce.number().int().min(1000).max(60000).default(5000),
  PDF_MAX_FILE_BYTES: z.coerce.number().int().min(1).max(26214400).default(26214400),
  PDF_MAX_PAGES: z.coerce.number().int().min(1).max(200).default(200),
  PDF_MAX_TEXT_ITEMS: z.coerce.number().int().min(1).max(300000).default(100000),
  PDF_MAX_TEXT_CHARS: z.coerce.number().int().min(1).max(5000000).default(2000000),
  PDF_EXTRACTION_TIMEOUT_MS: z.coerce.number().int().min(1000).max(180000).default(120000),
  PDF_READ_URL_TTL_SECONDS: z.coerce.number().int().min(30).max(900).default(300),
  SESSION_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(60)
    .max(86400)
    .default(28800),
  GEMINI_API_KEY: optionalString,
  GEMINI_MODEL_SEGMENTATION: optionalString,
  GEMINI_MODEL_CLASSIFICATION: optionalString,
  SEGMENTATION_MAX_INPUT_TOKENS: z.coerce.number().int().min(2048).max(32000).default(12000),
  SEGMENTATION_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(512).max(8192).default(4000),
  SEGMENTATION_MAX_WINDOWS: z.coerce.number().int().min(1).max(40).default(30),
  SEGMENTATION_MAX_REPAIR_ATTEMPTS: z.coerce.number().int().min(0).max(2).default(1),
  SEGMENTATION_MAX_SECTIONS: z.coerce.number().int().min(1).max(50).default(50),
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
