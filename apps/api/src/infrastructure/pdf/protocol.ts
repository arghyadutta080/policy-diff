import type { SourceBlock } from "@policydiff/contracts";

export const parserVersion = "pdfjs-6.5.438-layout-1";
export type ParsedBlock = Omit<SourceBlock, "id">;
export type ParsedPage = {
  pageNumber: number;
  width: number;
  height: number;
  rotation: number;
  crop: number[];
  extractedText: string;
  warnings: string[];
  blocks: ParsedBlock[];
};
export type ParserReply =
  | { type: "opened"; pageCount: number }
  | { type: "page"; page: ParsedPage }
  | { type: "error"; code: string };
