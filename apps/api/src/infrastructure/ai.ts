import { ChatGoogle } from "@langchain/google/node";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { AIMessage } from "@langchain/core/messages";
import type { Env } from "../config/env.js";
export const categorySchema = z.object({
  category: z.enum(["leave", "insurance", "subscription", "other"]),
});
export type AiTask =
  "segmentation" | "comparison" | "rules" | "summary" | "assistant";
export function modelFactory(env: Env, task: AiTask) {
  const models = {
    segmentation: env.GEMINI_MODEL_SEGMENTATION,
    comparison: env.GEMINI_MODEL_COMPARISON,
    rules: env.GEMINI_MODEL_RULES,
    summary: env.GEMINI_MODEL_SUMMARY,
    assistant: env.GEMINI_MODEL_ASSISTANT,
  };
  const model = models[task];
  if (!env.GEMINI_API_KEY || !model) throw new Error("GEMINI_NOT_CONFIGURED");
  return {
    model,
    client: new ChatGoogle({
      model,
      apiKey: env.GEMINI_API_KEY,
      maxRetries: 0,
    }),
  };
}
// Retry transient provider errors only; never schema/invalid request/auth errors.
export async function transientRetry<T>(
  operation: () => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      const code = Number(
        (error as { status?: number; statusCode?: number }).status ??
          (error as { statusCode?: number }).statusCode,
      );
      if (attempt >= 2 || ![429, 500, 502, 503, 504].includes(code))
        throw error;
      await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** attempt));
    }
  }
}
export async function structuredSmoke(env: Env) {
  const { client, model } = modelFactory(env, "summary");
  const start = Date.now();
  const result = await transientRetry(() =>
    client
      .withStructuredOutput(categorySchema, { includeRaw: true })
      .invoke(
        "Synthetic fixture: Employees receive twenty days of paid annual leave. Classify the policy.",
        {
          signal: AbortSignal.timeout(env.AI_TIMEOUT_MS),
          runName: "policydiff-m1-synthetic-classification",
          metadata: {
            environment: env.NODE_ENV,
            milestone: "1",
            task: "infrastructure-smoke",
            promptVersion: "m1-category-v1",
            model,
            fixture: "synthetic-leave-001",
          },
        },
      ),
  );
  const parsed = categorySchema.parse(result.parsed);
  if (parsed.category !== "leave")
    throw new Error("SYNTHETIC_CLASSIFICATION_MISMATCH");
  return {
    ...parsed,
    model,
    promptVersion: "m1-category-v1",
    elapsedMs: Date.now() - start,
    usage:
      result.raw instanceof AIMessage ? result.raw.usage_metadata : undefined,
  };
}
export function embeddingProvider(env: Env) {
  if (!env.GEMINI_API_KEY || !env.GEMINI_EMBEDDING_MODEL)
    throw new Error("EMBEDDINGS_NOT_CONFIGURED");
  const model = env.GEMINI_EMBEDDING_MODEL;
  const dimensions = env.GEMINI_EMBEDDING_DIMENSIONS;
  const client = new GoogleGenAI({
    apiKey: env.GEMINI_API_KEY,
    httpOptions: { timeout: env.AI_TIMEOUT_MS },
  });
  return {
    identity: { model, dimensions, preprocessingVersion: "plain-text-v1" },
    async embed(texts: string[]) {
      if (!texts.length || texts.length > 100)
        throw new Error("INVALID_EMBEDDING_BATCH");
      const response = await transientRetry(() =>
        client.models.embedContent({
          model,
          contents: texts,
          config: { outputDimensionality: dimensions },
        }),
      );
      const vectors = response.embeddings?.map((e) => e.values ?? []) ?? [];
      if (
        vectors.length !== texts.length ||
        vectors.some(
          (v) => v.length !== dimensions || v.some((n) => !Number.isFinite(n)),
        )
      )
        throw new Error("INVALID_EMBEDDING_DIMENSIONS");
      return vectors;
    },
  };
}
