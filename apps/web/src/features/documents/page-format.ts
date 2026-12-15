import type { PageRange } from "@policydiff/contracts";

/**
 * Formats contiguous or discontiguous page ranges concisely (e.g. "Pages 14–19 · 6 pages").
 */
export function formatPageRanges(ranges: PageRange[], includeCount = true): string {
  if (!ranges.length) return "Pages —";
  const parts = ranges.map((range) =>
    range.startPage === range.endPage
      ? `${range.startPage}`
      : `${range.startPage}–${range.endPage}`,
  );
  const total = ranges.reduce(
    (sum, range) => sum + (range.endPage - range.startPage + 1),
    0,
  );
  const label =
    ranges.length === 1 && ranges[0].startPage === ranges[0].endPage
      ? `Page ${parts[0]}`
      : `Pages ${parts.join(", ")}`;
  return includeCount
    ? `${label} · ${total} page${total === 1 ? "" : "s"}`
    : label;
}

/**
 * Converts a sorted list of standalone page numbers into grouped page-range strings.
 */
export function formatPageNumbers(pages: number[]): string {
  if (!pages.length) return "";
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  const ranges: PageRange[] = [];
  for (const page of sorted) {
    const prev = ranges.at(-1);
    if (prev && prev.endPage + 1 === page) prev.endPage = page;
    else ranges.push({ startPage: page, endPage: page });
  }
  return formatPageRanges(ranges, false);
}

/**
 * Expands page ranges into sorted distinct PDF page numbers.
 */
export function expandPageRanges(ranges: PageRange[]): number[] {
  const pages: number[] = [];
  const seen = new Set<number>();
  for (const range of ranges) {
    for (let page = range.startPage; page <= range.endPage; page++) {
      if (!seen.has(page)) {
        seen.add(page);
        pages.push(page);
      }
    }
  }
  return pages.sort((a, b) => a - b);
}
