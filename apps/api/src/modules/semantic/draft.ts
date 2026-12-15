import { randomUUID } from "node:crypto";
import type {
  CategoryHeading,
  DraftEdit,
  PageRange,
  ReviewDraft,
  ReviewedSection,
} from "@policydiff/contracts";

export const ordered = (values: Iterable<number>) =>
  [...new Set(values)].sort((a, b) => a - b);

export function mergePageRanges(
  ranges: PageRange[],
  maxPage?: number,
): PageRange[] {
  const normalized = ranges
    .map((range) => ({
      startPage: Math.max(1, Math.min(range.startPage, maxPage ?? range.startPage)),
      endPage: Math.max(1, Math.min(range.endPage, maxPage ?? range.endPage)),
    }))
    .filter((range) => range.startPage <= range.endPage)
    .sort((a, b) => a.startPage - b.startPage || a.endPage - b.endPage);

  const merged: PageRange[] = [];
  for (const range of normalized) {
    const prev = merged.at(-1);
    if (prev && range.startPage <= prev.endPage + 1) {
      prev.endPage = Math.max(prev.endPage, range.endPage);
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}

export function rangeBounds(ranges: PageRange[]) {
  const merged = mergePageRanges(ranges);
  if (!merged.length) return { startPage: 1, endPage: 1, pageRanges: [] as PageRange[] };
  return {
    startPage: merged[0].startPage,
    endPage: merged[merged.length - 1].endPage,
    pageRanges: merged,
  };
}

export function uncoveredPagesOf(
  sections: Pick<ReviewedSection, "pageRanges">[],
  pageCount: number,
): number[] {
  const covered = new Set<number>();
  for (const section of sections) {
    for (const range of section.pageRanges) {
      for (let page = range.startPage; page <= range.endPage; page++) {
        covered.add(page);
      }
    }
  }
  const missing: number[] = [];
  for (let page = 1; page <= pageCount; page++) {
    if (!covered.has(page)) missing.push(page);
  }
  return missing;
}

export function filterHeadingsForRanges(
  headings: CategoryHeading[],
  ranges: PageRange[],
): CategoryHeading[] {
  return headings
    .filter((item) =>
      ranges.some(
        (range) =>
          item.pageNumber >= range.startPage && item.pageNumber <= range.endPage,
      ),
    )
    .slice(0, 40);
}

export function makeCategory(
  title: string,
  pageRanges: PageRange[],
  headings: CategoryHeading[],
  description = "",
  canonicalTopic = title,
  reviewReasons: string[] = [],
): ReviewedSection {
  const bounds = rangeBounds(pageRanges);
  return {
    id: randomUUID(),
    title,
    canonicalTopic,
    description,
    startPage: bounds.startPage,
    endPage: bounds.endPage,
    pageRanges: bounds.pageRanges,
    headings: filterHeadingsForRanges(headings, bounds.pageRanges),
    primary: [],
    shared: [],
    dependencies: [],
    reviewReasons,
  };
}

/**
 * Ensures older or partially hydrated draft JSON rows conform cleanly to page-range fields.
 */
export function normalizeDraft(
  raw: Partial<ReviewDraft>,
  fallbackPageCount: number,
): ReviewDraft {
  const pageCount = Math.max(1, raw.pageCount ?? fallbackPageCount);
  const sections: ReviewedSection[] = (raw.sections ?? []).map((section) => {
    const rawRanges =
      Array.isArray(section.pageRanges) && section.pageRanges.length
        ? section.pageRanges
        : section.startPage && section.endPage
          ? [{ startPage: section.startPage, endPage: section.endPage }]
          : [{ startPage: 1, endPage: pageCount }];
    const bounds = rangeBounds(mergePageRanges(rawRanges, pageCount));
    return {
      ...section,
      startPage: bounds.startPage,
      endPage: bounds.endPage,
      pageRanges: bounds.pageRanges.length
        ? bounds.pageRanges
        : [{ startPage: bounds.startPage, endPage: bounds.endPage }],
      headings: Array.isArray(section.headings) ? section.headings : [],
      primary: Array.isArray(section.primary) ? section.primary : [],
      shared: Array.isArray(section.shared) ? section.shared : [],
      dependencies: Array.isArray(section.dependencies) ? section.dependencies : [],
      reviewReasons: Array.isArray(section.reviewReasons) ? section.reviewReasons : [],
    };
  });

  return {
    title: raw.title ?? "Policy document",
    description: raw.description ?? "",
    strategy: raw.strategy,
    pageCount,
    tocDetected: raw.tocDetected,
    tocPages: raw.tocPages,
    sections,
    unresolved: Array.isArray(raw.unresolved) ? raw.unresolved : [],
  };
}

export function editCategoryDraft(
  draft: ReviewDraft,
  edit: DraftEdit,
  pageCount: number,
  allHeadings: CategoryHeading[],
  limit: number,
  invalidEdit: (message: string) => Error,
): ReviewDraft {
  const next = normalizeDraft(draft, pageCount);

  if (edit.type === "collection") {
    return { ...next, title: edit.title, description: edit.description };
  }

  if (edit.type === "add") {
    if (next.sections.length >= limit) {
      throw invalidEdit("The category limit has been reached.");
    }
    if (edit.endPage > pageCount || edit.startPage > edit.endPage) {
      throw invalidEdit(`Page bounds must sit within pages 1–${pageCount}.`);
    }
    const created = makeCategory(
      edit.title,
      [{ startPage: edit.startPage, endPage: edit.endPage }],
      allHeadings,
    );
    const sections = [...next.sections, created].sort(
      (a, b) => a.startPage - b.startPage || a.endPage - b.endPage,
    );
    return {
      ...next,
      sections,
      unresolved: uncoveredPagesOf(sections, pageCount),
    };
  }

  const index = next.sections.findIndex((item) => item.id === edit.sectionId);
  if (index === -1) throw invalidEdit("Policy category not found.");
  const section = next.sections[index];

  if (edit.type === "rename") {
    const pageRanges = edit.pageRanges
      ? mergePageRanges(edit.pageRanges, pageCount)
      : section.pageRanges;
    if (!pageRanges.length) {
      throw invalidEdit(`Page bounds must sit within pages 1–${pageCount}.`);
    }
    const bounds = rangeBounds(pageRanges);
    const updated: ReviewedSection = {
      ...section,
      title: edit.title,
      canonicalTopic: edit.topic,
      description: edit.description,
      startPage: bounds.startPage,
      endPage: bounds.endPage,
      pageRanges: bounds.pageRanges,
      headings: filterHeadingsForRanges(allHeadings, bounds.pageRanges),
    };
    const sections = next.sections
      .map((item, i) => (i === index ? updated : item))
      .sort((a, b) => a.startPage - b.startPage || a.endPage - b.endPage);
    return {
      ...next,
      sections,
      unresolved: uncoveredPagesOf(sections, pageCount),
    };
  }

  if (edit.type === "remove") {
    if (next.sections.length <= 1) {
      throw invalidEdit("Keep at least one category in the policy collection.");
    }
    const sections = next.sections.filter((item) => item.id !== section.id);
    return {
      ...next,
      sections,
      unresolved: uncoveredPagesOf(sections, pageCount),
    };
  }

  if (edit.type === "merge") {
    const target = next.sections.find((item) => item.id === edit.targetId);
    if (!target || target.id === section.id) {
      throw invalidEdit("Choose a different category to merge.");
    }
    const mergedRanges = mergePageRanges(
      [...section.pageRanges, ...target.pageRanges],
      pageCount,
    );
    const bounds = rangeBounds(mergedRanges);
    const updated: ReviewedSection = {
      ...section,
      startPage: bounds.startPage,
      endPage: bounds.endPage,
      pageRanges: bounds.pageRanges,
      headings: filterHeadingsForRanges(allHeadings, bounds.pageRanges),
      reviewReasons: orderedStrings([
        ...section.reviewReasons,
        ...target.reviewReasons,
      ]),
    };
    const sections = next.sections
      .filter((item) => item.id !== target.id)
      .map((item) => (item.id === section.id ? updated : item))
      .sort((a, b) => a.startPage - b.startPage || a.endPage - b.endPage);
    return {
      ...next,
      sections,
      unresolved: uncoveredPagesOf(sections, pageCount),
    };
  }

  if (edit.type === "split") {
    if (next.sections.length >= limit) {
      throw invalidEdit("The category limit has been reached.");
    }
    const before: PageRange[] = [];
    const after: PageRange[] = [];
    for (const range of section.pageRanges) {
      if (range.endPage < edit.splitPage) before.push(range);
      else if (range.startPage >= edit.splitPage) after.push(range);
      else {
        before.push({ startPage: range.startPage, endPage: edit.splitPage - 1 });
        after.push({ startPage: edit.splitPage, endPage: range.endPage });
      }
    }
    if (!before.length || !after.length) {
      throw invalidEdit(
        `Choose a split page strictly inside pages ${section.startPage + 1}–${section.endPage}.`,
      );
    }
    const firstBounds = rangeBounds(before);
    const first: ReviewedSection = {
      ...section,
      startPage: firstBounds.startPage,
      endPage: firstBounds.endPage,
      pageRanges: firstBounds.pageRanges,
      headings: filterHeadingsForRanges(allHeadings, firstBounds.pageRanges),
    };
    const second = makeCategory(edit.title, after, allHeadings);
    const sections = [
      ...next.sections.filter((item) => item.id !== section.id),
      first,
      second,
    ].sort((a, b) => a.startPage - b.startPage || a.endPage - b.endPage);
    return {
      ...next,
      sections,
      unresolved: uncoveredPagesOf(sections, pageCount),
    };
  }

  return next;
}

function orderedStrings(values: string[]) {
  return [...new Set(values)].slice(0, 12);
}
