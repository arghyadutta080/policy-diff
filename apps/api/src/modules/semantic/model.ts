import { z } from "zod";
import { GoogleGenAI } from "@google/genai";
import { ChatPromptTemplate } from "@langchain/core/prompts";
import { documentTypeSchema } from "@policydiff/contracts";
import { modelFactory, transientRetry } from "../../infrastructure/ai.js";
import type { Env } from "../../config/env.js";

export const promptVersion = "policy-index-v2";
export const unitVersion = "page-ranges-v2";

export class SemanticFailure extends Error {
  constructor(
    readonly code: string,
    readonly retryable = false,
  ) {
    super(code);
  }
}

export const settingsSchema = z.object({
  input: z.number().int().min(2048).max(32000),
  output: z.number().int().min(512).max(8192),
  windows: z.number().int().min(1).max(40),
  repairs: z.number().int().min(0).max(2),
  sections: z.number().int().min(1).max(50),
});
export type SemanticSettings = z.infer<typeof settingsSchema>;

const pageNumber = z.number().int().min(1).max(1000);
const label = z.string().trim().min(1).max(160);
const reason = z.string().trim().min(1).max(260);
const summary = z.string().trim().max(400);

export const intakeSchema = z.object({
  documentType: documentTypeSchema,
  title: label,
  suggestedCategory: label.nullable(),
  description: summary,
  reason,
  evidencePages: z.array(pageNumber).min(1).max(8),
  hasToc: z.boolean(),
  tocPages: z.array(pageNumber).max(6),
  tocEntries: z
    .array(
      z.object({
        title: label,
        printedPage: z.number().int().min(1).max(1000),
      }),
    )
    .max(120),
  affectedTopics: z.array(label).max(12),
  amendmentFacts: z
    .array(
      z.object({
        page: pageNumber,
        quote: z.string().trim().min(1).max(220),
        kind: z.enum(["effective_date", "reference", "topic"]),
      }),
    )
    .max(16),
  reviewReasons: z.array(reason).max(6),
});
export type IntakeProposal = z.infer<typeof intakeSchema>;

export const tocCategoriesSchema = z.object({
  collectionTitle: label,
  collectionDescription: summary,
  categories: z
    .array(
      z.object({
        title: label,
        canonicalTopic: label,
        description: summary,
        tocIndices: z.array(z.number().int().min(0).max(120)).min(1).max(60),
        reviewReasons: z.array(reason).max(4),
      }),
    )
    .min(1)
    .max(50),
});
export type TocCategoriesProposal = z.infer<typeof tocCategoriesSchema>;

export const headingCategoriesSchema = z.object({
  collectionTitle: label,
  collectionDescription: summary,
  categories: z
    .array(
      z.object({
        title: label,
        canonicalTopic: label,
        description: summary,
        headingIndices: z
          .array(z.number().int().min(0).max(800))
          .min(1)
          .max(200),
        reviewReasons: z.array(reason).max(4),
      }),
    )
    .min(1)
    .max(50),
});
export type HeadingCategoriesProposal = z.infer<
  typeof headingCategoriesSchema
>;

// Lightweight Gemini wire schemas prevent structured-output grammar state limits;
// strict bounds and local page grounding run right after model invocation.
const wireInt = z.number().int();
const wireText = z.string();

export const wireIntakeSchema = z.object({
  documentType: documentTypeSchema,
  title: wireText,
  suggestedCategory: wireText.nullable(),
  description: wireText,
  reason: wireText,
  evidencePages: z.array(wireInt),
  hasToc: z.boolean(),
  tocPages: z.array(wireInt),
  tocEntries: z.array(z.object({ title: wireText, printedPage: wireInt })),
  affectedTopics: z.array(wireText),
  amendmentFacts: z.array(
    z.object({
      page: wireInt,
      quote: wireText,
      kind: z.enum(["effective_date", "reference", "topic"]),
    }),
  ),
  reviewReasons: z.array(wireText),
});

export const wireTocCategoriesSchema = z.object({
  collectionTitle: wireText,
  collectionDescription: wireText,
  categories: z.array(
    z.object({
      title: wireText,
      canonicalTopic: wireText,
      description: wireText,
      tocIndices: z.array(wireInt),
      reviewReasons: z.array(wireText),
    }),
  ),
});

export const wireHeadingCategoriesSchema = z.object({
  collectionTitle: wireText,
  collectionDescription: wireText,
  categories: z.array(
    z.object({
      title: wireText,
      canonicalTopic: wireText,
      description: wireText,
      headingIndices: z.array(wireInt),
      reviewReasons: z.array(wireText),
    }),
  ),
});

const clampNonEmpty = (value: unknown, max: number) => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
};

const trimStringArray = (value: unknown, maxItems: number, maxLen: number) =>
  Array.isArray(value)
    ? value
        .map((entry) => clampNonEmpty(entry, maxLen))
        .filter((entry): entry is string => entry !== null)
        .slice(0, maxItems)
    : [];

const uniqueInts = (value: unknown, maxItems: number) =>
  Array.isArray(value)
    ? [
        ...new Set(
          value.filter((entry): entry is number => Number.isInteger(entry)),
        ),
      ].slice(0, maxItems)
    : [];

export function normalizeIntakeRaw(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const data = raw as Record<string, unknown>;
  const rawToc = Array.isArray(data.tocEntries)
    ? data.tocEntries
        .map((item) => {
          if (!item || typeof item !== "object") return null;
          const row = item as Record<string, unknown>;
          const title = clampNonEmpty(row.title, 160);
          if (!title || !Number.isInteger(row.printedPage)) return null;
          return { title, printedPage: row.printedPage as number };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
        .slice(0, 120)
    : [];
  const rawFacts = Array.isArray(data.amendmentFacts)
    ? data.amendmentFacts
        .map((item) => {
          if (!item || typeof item !== "object") return null;
          const row = item as Record<string, unknown>;
          const quote = clampNonEmpty(row.quote, 220);
          if (!quote || !Number.isInteger(row.page)) return null;
          return { page: row.page, quote, kind: row.kind };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
        .slice(0, 16)
    : [];
  return {
    ...data,
    title: clampNonEmpty(data.title, 160) ?? "Policy document",
    suggestedCategory: clampNonEmpty(data.suggestedCategory, 160),
    description: clampNonEmpty(data.description, 400) ?? "",
    reason: clampNonEmpty(data.reason, 260) ?? "",
    evidencePages: uniqueInts(data.evidencePages, 8),
    hasToc: Boolean(data.hasToc),
    tocPages: uniqueInts(data.tocPages, 6),
    tocEntries: rawToc,
    affectedTopics: trimStringArray(data.affectedTopics, 12, 160),
    amendmentFacts: rawFacts,
    reviewReasons: trimStringArray(data.reviewReasons, 6, 260),
  };
}

export function normalizeCategoriesRaw(
  mode: "toc" | "headings",
  raw: unknown,
  maxSections: number,
) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const data = raw as Record<string, unknown>;
  const indexKey = mode === "toc" ? "tocIndices" : "headingIndices";
  const maxIdxCount = mode === "toc" ? 60 : 200;
  const categories = Array.isArray(data.categories)
    ? data.categories
        .map((item) => {
          if (!item || typeof item !== "object") return null;
          const cat = item as Record<string, unknown>;
          const indices = uniqueInts(cat[indexKey], maxIdxCount);
          const title = clampNonEmpty(cat.title, 160);
          if (!title || !indices.length) return null;
          return {
            title,
            canonicalTopic: clampNonEmpty(cat.canonicalTopic, 160) ?? title,
            description: clampNonEmpty(cat.description, 400) ?? "",
            [indexKey]: indices,
            reviewReasons: trimStringArray(cat.reviewReasons, 4, 260),
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
        .slice(0, maxSections)
    : [];
  return {
    collectionTitle: clampNonEmpty(data.collectionTitle, 160) ?? "Policy index",
    collectionDescription: clampNonEmpty(data.collectionDescription, 400) ?? "",
    categories,
  };
}

const counterCache = new Map<string, GoogleGenAI>();
const chatCache = new Map<
  string,
  ReturnType<typeof modelFactory>["client"]
>();

function getTokenCounter(env: Env) {
  const key = `${env.GEMINI_API_KEY}:${env.AI_TIMEOUT_MS}`;
  let counter = counterCache.get(key);
  if (!counter) {
    counter = new GoogleGenAI({
      apiKey: env.GEMINI_API_KEY!,
      httpOptions: { timeout: env.AI_TIMEOUT_MS },
    });
    counterCache.set(key, counter);
  }
  return counter;
}

function getStructuredClient(
  env: Env,
  task: "classification" | "segmentation",
  model: string,
  maxOutputTokens: number,
) {
  const key = `${env.GEMINI_API_KEY}:${model}:${maxOutputTokens}`;
  let client = chatCache.get(key);
  if (!client) {
    client = modelFactory(env, task, { model, maxOutputTokens }).client;
    chatCache.set(key, client);
  }
  return client;
}

export type StructuredCallResult<T> = {
  result: T;
  model: string;
  usage: {
    input: number | null;
    output: number | null;
    total: number | null;
  } | null;
};

/**
 * Invokes a LangChain ChatPromptTemplate piped to ChatGoogle.withStructuredOutput(),
 * enforces token budgets, retries transient 429/5xx spikes, and validates strictly with Zod.
 */
export async function invokeLangChainStructured<T extends Record<string, unknown>>(
  env: Env,
  params: {
    task: "classification" | "segmentation";
    model: string;
    settings: SemanticSettings;
    systemPrompt: string;
    humanInput: unknown;
    wireSchema: z.ZodTypeAny;
    coerceRaw: (raw: unknown) => unknown;
    strictSchema: z.ZodType<T>;
    validate: (value: T) => T;
    signal: AbortSignal;
  },
): Promise<StructuredCallResult<T>> {
  const {
    task,
    model,
    settings,
    systemPrompt,
    humanInput,
    wireSchema,
    coerceRaw,
    strictSchema,
    validate,
    signal,
  } = params;

  const client = getStructuredClient(env, task, model, settings.output);
  const promptTemplate = ChatPromptTemplate.fromMessages([
    ["system", "{systemInstructions}"],
    ["human", "EVIDENCE_JSON:\n{evidenceJson}"],
  ]);

  const variables = {
    systemInstructions: systemPrompt,
    evidenceJson: JSON.stringify(humanInput),
  };

  const formattedText = `${systemPrompt}\nEVIDENCE_JSON:\n${variables.evidenceJson}`;
  const attemptTimeoutMs = Math.max(env.AI_TIMEOUT_MS, 45_000);
  const attemptSignal = () =>
    AbortSignal.any([signal, AbortSignal.timeout(attemptTimeoutMs)]);

  try {
    const counter = getTokenCounter(env);
    const count = await transientRetry(
      () =>
        counter.models.countTokens({
          model,
          contents: formattedText,
          config: { abortSignal: attemptSignal() },
        }),
      signal,
    );
    if (
      typeof count.totalTokens !== "number" ||
      count.totalTokens > settings.input - 800
    ) {
      throw new SemanticFailure("SEMANTIC_INPUT_LIMIT");
    }

    const runnable = promptTemplate.pipe(
      client.withStructuredOutput(wireSchema, { includeRaw: true }),
    );
    const response = (await transientRetry(
      () => runnable.invoke(variables, { signal: attemptSignal() }),
      signal,
    )) as {
      parsed: unknown;
      raw?: {
        usage_metadata?: {
          input_tokens?: number;
          output_tokens?: number;
          total_tokens?: number;
        };
        response_metadata?: Record<string, unknown>;
      };
    };

    const parsed = strictSchema.safeParse(coerceRaw(response.parsed));
    if (!parsed.success) throw new SemanticFailure("SEMANTIC_INVALID_OUTPUT");

    const verified = validate(parsed.data);
    const usage = response.raw?.usage_metadata;
    const providerModel =
      response.raw?.response_metadata?.model_name ??
      response.raw?.response_metadata?.modelVersion;

    return {
      result: verified,
      model:
        typeof providerModel === "string" &&
        /^[a-zA-Z0-9_.:/-]{1,160}$/.test(providerModel)
          ? providerModel
          : model,
      usage: usage
        ? {
            input: usage.input_tokens ?? null,
            output: usage.output_tokens ?? null,
            total: usage.total_tokens ?? null,
          }
        : null,
    };
  } catch (error) {
    if (error instanceof SemanticFailure) throw error;
    const value = error as
      | {
          status?: unknown;
          statusCode?: unknown;
          cause?: { status?: unknown; statusCode?: unknown };
        }
      | undefined;
    const status = Number(
      value?.status ??
        value?.statusCode ??
        value?.cause?.status ??
        value?.cause?.statusCode,
    );
    if ([400, 401, 403, 404].includes(status)) {
      throw new SemanticFailure("SEMANTIC_MODEL_UNAVAILABLE");
    }
    if (status === 422) {
      throw new SemanticFailure("SEMANTIC_INVALID_OUTPUT");
    }
    throw new SemanticFailure("SEMANTIC_PROVIDER_UNAVAILABLE", true);
  }
}
