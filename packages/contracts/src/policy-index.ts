import { z } from "zod";

export const documentTypeSchema = z.enum([
  "POLICY_BUNDLE",
  "STANDALONE_POLICY",
  "CIRCULAR_OR_AMENDMENT",
  "NON_POLICY_DOCUMENT",
  "UNCERTAIN",
]);
export type DocumentType = z.infer<typeof documentTypeSchema>;

export const consentVersion = "gemini-extracted-text-v1";

export const policyIndexStartSchema = z
  .object({
    consent: z.literal(consentVersion),
    previousRunId: z.uuid().optional(),
    documentType: documentTypeSchema.exclude(["UNCERTAIN"]).optional(),
    reorganize: z.boolean().optional(),
  })
  .strict();

const pageBound = z.number().int().min(1).max(1000);

export const pageRangeSchema = z
  .object({ startPage: pageBound, endPage: pageBound })
  .strict()
  .refine((value) => value.startPage <= value.endPage, {
    message: "Start page cannot exceed end page.",
  });
export type PageRange = z.infer<typeof pageRangeSchema>;

const version = z.number().int().positive();
const categoryId = z.uuid();
const text = z.string().trim().min(1).max(160);
const description = z.string().trim().max(600);

export const policyIndexEditSchema = z
  .object({
    version,
    edit: z.discriminatedUnion("type", [
      z
        .object({ type: z.literal("collection"), title: text, description })
        .strict(),
      z
        .object({
          type: z.literal("rename"),
          categoryId,
          title: text,
          topic: text,
          description,
          pageRanges: z.array(pageRangeSchema).min(1).max(12).optional(),
        })
        .strict(),
      z
        .object({ type: z.literal("merge"), categoryId, targetId: categoryId })
        .strict(),
      z
        .object({
          type: z.literal("split"),
          categoryId,
          title: text,
          splitPage: pageBound,
        })
        .strict(),
      z
        .object({
          type: z.literal("add"),
          title: text,
          startPage: pageBound,
          endPage: pageBound,
        })
        .strict()
        .refine((value) => value.startPage <= value.endPage, {
          message: "Start page cannot exceed end page.",
        }),
      z.object({ type: z.literal("remove"), categoryId }).strict(),
    ]),
  })
  .strict();

export const policyIndexApproveSchema = z
  .object({ version, acknowledgeUnresolved: z.boolean().default(false) })
  .strict();

export type DraftEdit = z.infer<typeof policyIndexEditSchema>["edit"];

export type CategoryHeading = {
  title: string;
  pageNumber: number;
  blockId?: string;
};

export type EvidenceFact = {
  page: number;
  quote: string;
  kind: "effective_date" | "reference" | "topic";
};

export type Classification = {
  documentType: DocumentType;
  suggestedCollectionName: string | null;
  suggestedCategory: string | null;
  reason: string;
  evidencePages: number[];
  affectedTopics: string[];
  facts: EvidenceFact[];
  reviewRequired: boolean;
  reviewReasons: string[];
};

export type IndexedCategory = {
  id: string;
  title: string;
  canonicalTopic: string;
  description: string;
  startPage: number;
  endPage: number;
  pageRanges: PageRange[];
  headings: CategoryHeading[];
  reviewReasons: string[];
};

export type IndexStrategy = "TOC" | "HEADINGS" | "STANDALONE" | "OTHER";

export type PolicyIndexDraft = {
  title: string;
  description: string;
  strategy?: IndexStrategy;
  pageCount?: number;
  tocDetected?: boolean;
  tocPages?: number[];
  categories: IndexedCategory[];
  unassignedPages: number[];
};

export type IndexingQuality = {
  missingText: boolean;
  missingGeometry: boolean;
  truncated: boolean;
  uncertainOrder: boolean;
};

export type PolicyLibrary = {
  collections: {
    id: string;
    documentId: string;
    documentName: string;
    pageCount: number | null;
    title: string;
    description: string;
    categories: {
      id: string;
      title: string;
      description: string;
      startPage: number;
      endPage: number;
      pageRanges: PageRange[];
      headingsCount: number;
    }[];
  }[];
  amendments: {
    id: string;
    documentId: string;
    title: string;
    topics: string[];
  }[];
};
