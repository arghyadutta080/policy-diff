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
export const semanticStartSchema = z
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
const sectionId = z.uuid();
const text = z.string().trim().min(1).max(160);
const description = z.string().trim().max(600);

export const semanticEditSchema = z
  .object({
    version,
    edit: z.discriminatedUnion("type", [
      z
        .object({ type: z.literal("collection"), title: text, description })
        .strict(),
      z
        .object({
          type: z.literal("rename"),
          sectionId,
          title: text,
          topic: text,
          description,
          pageRanges: z.array(pageRangeSchema).min(1).max(12).optional(),
        })
        .strict(),
      z
        .object({ type: z.literal("merge"), sectionId, targetId: sectionId })
        .strict(),
      z
        .object({
          type: z.literal("split"),
          sectionId,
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
      z.object({ type: z.literal("remove"), sectionId }).strict(),
    ]),
  })
  .strict();

export const semanticApproveSchema = z
  .object({ version, acknowledgeUnresolved: z.boolean().default(false) })
  .strict();
export type DraftEdit = z.infer<typeof semanticEditSchema>["edit"];

export type CategoryHeading = {
  title: string;
  pageNumber: number;
  blockId?: string;
};

export type EvidenceFact = {
  unit: number;
  quote: string;
  kind: "effective_date" | "reference" | "topic";
};

export type Classification = {
  documentType: DocumentType;
  suggestedCollectionName: string | null;
  suggestedCategory: string | null;
  reason: string;
  evidenceUnitIds: number[];
  affectedTopics: string[];
  facts: EvidenceFact[];
  reviewRequired: boolean;
  reviewReasons: string[];
};

export type ReviewedSection = {
  id: string;
  title: string;
  canonicalTopic: string;
  description: string;
  startPage: number;
  endPage: number;
  pageRanges: PageRange[];
  headings: CategoryHeading[];
  primary: number[];
  shared: number[];
  reviewReasons: string[];
  dependencies: {
    targetId: string;
    supportingOrdinals: number[];
    reason: string;
  }[];
};

export type IndexStrategy = "TOC" | "HEADINGS" | "STANDALONE" | "OTHER";

export type ReviewDraft = {
  title: string;
  description: string;
  strategy?: IndexStrategy;
  pageCount?: number;
  tocDetected?: boolean;
  tocPages?: number[];
  sections: ReviewedSection[];
  unresolved: number[];
};

export type SemanticUnitSummary = {
  ordinal: number;
  kind: string;
  text: string;
  firstPage: number;
  lastPage: number;
  warnings: string[];
};

export type SemanticQuality = {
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
    sections: {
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
