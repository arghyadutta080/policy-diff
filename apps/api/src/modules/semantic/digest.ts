import type { Database } from "@policydiff/database";
import type {
  CategoryHeading,
  OutlineItem,
  PageRange,
  SemanticQuality,
} from "@policydiff/contracts";

export type PageDigest = {
  pageNumber: number;
  text: string;
  normalizedText: string;
  lines: string[];
  warnings: string[];
};

export type HeadingCandidate = {
  index: number;
  blockId: string;
  pageNumber: number;
  title: string;
  level: number;
};

export type DocumentDigest = {
  pageCount: number;
  quality: SemanticQuality;
  outline: OutlineItem[];
  pages: PageDigest[];
  leadingPages: { pageNumber: number; lines: string[] }[];
  headings: HeadingCandidate[];
};

const proseNumbered = (text: string) =>
  /^(?:§\s*)?\d+(?:\.\d+)*[.)]?\s+\S/.test(text) &&
  (text.length > 78 || /[.?!]$/.test(text) || /:\s+\S.{20,}/.test(text));

const isCapsTitle = (text: string) => {
  const letters = text.replace(/[^A-Za-z]/g, "");
  return (
    letters.length >= 4 &&
    letters === letters.toUpperCase() &&
    text.length <= 115 &&
    !/[.?!]$/.test(text)
  );
};

const isSubtitle = (text: string) =>
  /^\([A-Z][A-Za-z0-9 &/,-]{3,85}\)$/.test(text);

const isShortNumbered = (text: string) =>
  /^(?:§\s*)?\d+(?:\.\d+)*[.)]?\s+\S/.test(text) && !proseNumbered(text);

const isTitleLine = (text: string) =>
  text.length >= 4 &&
  text.length <= 68 &&
  !/[.?!,;]$/.test(text) &&
  !/^(note|tip|disclaimer|example|page)\b/i.test(text) &&
  /^[A-Z][A-Za-z0-9\s/&()'–-]{3,67}$/.test(text) &&
  text.split(/\s+/).length <= 9;

export const normalizeText = (value: string) =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

function collectQuality(warnings: string[], quality: SemanticQuality) {
  for (const warning of warnings) {
    quality.missingText ||= /little or no|scan|no extractable/i.test(warning);
    quality.missingGeometry ||= /geometry|coordinates/i.test(warning);
    quality.truncated ||= /safety limit|truncat/i.test(warning);
    quality.uncertainOrder ||= /reading order|columns|table/i.test(warning);
  }
}

function signatureOf(text: string) {
  return text.trim().toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ");
}

/**
 * Loads a published PDF extraction in a single relational query and derives:
 * - margin-cleaned leading pages (pages 1..10) for classification and TOC detection
 * - normalized full-page text for deterministic TOC offset grounding
 * - ordered heading candidates across all pages for category bounds & UI sub-headings
 */
export async function loadDocumentDigest(
  db: Database,
  extractionId: string,
  assertActive: () => Promise<void>,
): Promise<DocumentDigest> {
  await assertActive();
  const extraction = await db.documentExtraction.findUnique({
    where: { id: extractionId },
    select: {
      pageCount: true,
      outline: true,
      pages: {
        orderBy: { pageNumber: "asc" },
        select: {
          pageNumber: true,
          warnings: true,
          blocks: {
            orderBy: { readingOrder: "asc" },
            select: {
              id: true,
              readingOrder: true,
              blockType: true,
              originalText: true,
              headingLevel: true,
            },
          },
        },
      },
    },
  });
  await assertActive();
  if (!extraction || !extraction.pages.length) {
    throw new Error("SEMANTIC_NO_TEXT");
  }

  const pageCount = extraction.pageCount ?? extraction.pages.length;
  const lineSpread = new Map<string, Set<number>>();
  for (const page of extraction.pages) {
    for (const block of page.blocks) {
      const sig = signatureOf(block.originalText);
      if (!sig || sig.length > 180) continue;
      let set = lineSpread.get(sig);
      if (!set) {
        set = new Set<number>();
        lineSpread.set(sig, set);
      }
      set.add(page.pageNumber);
    }
  }

  const marginThreshold = Math.max(3, Math.ceil(pageCount * 0.45));
  const isMarginBlock = (blockType: string, text: string) =>
    blockType === "header" ||
    blockType === "footer" ||
    (lineSpread.get(signatureOf(text))?.size ?? 0) >= marginThreshold;

  const quality: SemanticQuality = {
    missingText: false,
    missingGeometry: false,
    truncated: false,
    uncertainOrder: false,
  };

  const pages: PageDigest[] = [];
  const headings: HeadingCandidate[] = [];
  const leadingPages: { pageNumber: number; lines: string[] }[] = [];
  let leadingChars = 0;

  for (const page of extraction.pages) {
    const warnings = Array.isArray(page.warnings)
      ? page.warnings.filter((entry): entry is string => typeof entry === "string")
      : [];
    collectQuality(warnings, quality);

    const lines: string[] = [];
    const seenPageHeadings = new Set<string>();

    for (let i = 0; i < page.blocks.length; i++) {
      const block = page.blocks[i];
      const text = block.originalText.trim();
      if (!text || isMarginBlock(block.blockType, text)) continue;
      lines.push(text);

      if (page.pageNumber <= 10 && leadingChars < 16_000) {
        leadingChars += text.length + 1;
      }

      if (
        text.length >= 2 &&
        text.length <= 135 &&
        block.blockType !== "table_candidate" &&
        !proseNumbered(text)
      ) {
        const nextBlock = page.blocks[i + 1]?.originalText.trim() ?? "";
        const nextIsProse =
          nextBlock.length > text.length && !isTitleLine(nextBlock);
        const qualifies =
          (block.blockType === "heading" && !proseNumbered(text)) ||
          isCapsTitle(text) ||
          isSubtitle(text) ||
          isShortNumbered(text) ||
          (isTitleLine(text) && (block.readingOrder <= 5 || nextIsProse));

        const key = normalizeText(text);
        if (qualifies && key && !seenPageHeadings.has(key)) {
          seenPageHeadings.add(key);
          headings.push({
            index: headings.length,
            blockId: block.id,
            pageNumber: page.pageNumber,
            title: text,
            level: isCapsTitle(text) ? 1 : block.headingLevel ?? 2,
          });
        }
      }
    }

    const pageText = lines.join("\n");
    pages.push({
      pageNumber: page.pageNumber,
      text: pageText,
      normalizedText: normalizeText(pageText),
      lines,
      warnings,
    });

    if (page.pageNumber <= 10 && lines.length) {
      const hasTocCue =
        page.pageNumber <= 5 ||
        lines.some((line) => /\b(table\s+of\s+contents|contents|index)\b/i.test(line)) ||
        lines.filter((line) => /\b\d{1,3}\s*$/.test(line)).length >= 3;
      const boundedLines: string[] = [];
      let budget = hasTocCue ? 2400 : 1000;
      for (const line of lines) {
        if (budget - line.length < 0 && boundedLines.length > 0) break;
        boundedLines.push(line.slice(0, 220));
        budget -= Math.min(220, line.length) + 1;
      }
      leadingPages.push({ pageNumber: page.pageNumber, lines: boundedLines });
    }
  }

  if (!pages.some((page) => page.text.trim().length > 0)) {
    throw new Error("SEMANTIC_NO_TEXT");
  }

  const outline = Array.isArray(extraction.outline)
    ? (extraction.outline as OutlineItem[])
    : [];

  return {
    pageCount,
    quality,
    outline,
    pages,
    leadingPages,
    headings: headings.slice(0, 800),
  };
}

export type ResolvedTocEntry = {
  index: number;
  title: string;
  printedPage: number;
  startPage: number;
  endPage: number;
};

/**
 * Resolves TOC printed page numbers against actual extracted PDF pages (handling Roman
 * numeral front-matter offsets cleanly) and computes deterministic non-overlapping bounds.
 */
export function resolveTocEntries(
  entries: { title: string; printedPage: number }[],
  tocPages: number[],
  digest: DocumentDigest,
): ResolvedTocEntry[] {
  if (!entries.length) return [];

  const tocPageSet = new Set(tocPages);
  const pageMap = new Map(digest.pages.map((p) => [p.pageNumber, p.normalizedText]));
  const meaningfulTokens = (title: string) =>
    normalizeText(title)
      .split(" ")
      .filter((word) => word.length >= 3 && !/^\d+$/.test(word));

  const maxOffset = Math.min(25, Math.max(0, digest.pageCount - 1));
  let bestOffset = 0;
  let bestScore = -1;

  for (let offset = -5; offset <= maxOffset; offset++) {
    let score = 0;
    for (const entry of entries) {
      const candidatePage = entry.printedPage + offset;
      if (candidatePage < 1 || candidatePage > digest.pageCount) continue;
      if (tocPageSet.has(candidatePage)) continue;
      const pageText = pageMap.get(candidatePage);
      if (!pageText) continue;
      const words = meaningfulTokens(entry.title);
      if (!words.length) continue;
      const hits = words.filter((word) => pageText.includes(word)).length;
      if (hits >= Math.min(2, words.length)) score += hits;
    }
    if (score > bestScore || (score === bestScore && offset === 0)) {
      bestScore = score;
      bestOffset = offset;
    }
  }

  const normalized = entries
    .map((entry) => ({
      title: entry.title.trim(),
      printedPage: entry.printedPage,
      startPage: Math.max(
        1,
        Math.min(digest.pageCount, entry.printedPage + bestOffset),
      ),
    }))
    .filter((entry) => entry.title.length > 0)
    .sort((a, b) => a.startPage - b.startPage || a.printedPage - b.printedPage);

  // Deduplicate identical titles mapped to the same page.
  const unique: typeof normalized = [];
  for (const entry of normalized) {
    const prev = unique.at(-1);
    if (
      prev &&
      prev.startPage === entry.startPage &&
      normalizeText(prev.title) === normalizeText(entry.title)
    )
      continue;
    unique.push(entry);
  }

  return unique.map((entry, index) => {
    let endPage = digest.pageCount;
    for (let next = index + 1; next < unique.length; next++) {
      if (unique[next].startPage > entry.startPage) {
        endPage = Math.max(entry.startPage, unique[next].startPage - 1);
        break;
      }
    }
    return {
      index,
      title: entry.title,
      printedPage: entry.printedPage,
      startPage: entry.startPage,
      endPage,
    };
  });
}

/**
 * Returns clean deduplicated headings within the supplied page ranges, excluding TOC pages.
 */
export function headingsInRanges(
  digest: DocumentDigest,
  pageRanges: PageRange[],
  tocPages: number[] = [],
  limit = 40,
): CategoryHeading[] {
  const tocSet = new Set(tocPages);
  const inRange = (page: number) =>
    !tocSet.has(page) &&
    pageRanges.some((range) => page >= range.startPage && page <= range.endPage);

  const result: CategoryHeading[] = [];
  const seen = new Set<string>();
  for (const item of digest.headings) {
    if (!inRange(item.pageNumber)) continue;
    const key = `${item.pageNumber}:${normalizeText(item.title)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      title: item.title,
      pageNumber: item.pageNumber,
      blockId: item.blockId,
    });
    if (result.length >= limit) break;
  }
  return result;
}
