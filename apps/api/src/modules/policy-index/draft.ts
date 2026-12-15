import { randomUUID } from "node:crypto";
import type {
  CategoryHeading,
  DraftEdit,
  IndexedCategory,
  PageRange,
  PolicyIndexDraft,
} from "@policydiff/contracts";

export const ordered = (values: Iterable<number>) =>
  [...new Set(values)].sort((a, b) => a - b);

export function mergePageRanges(
  ranges: PageRange[],
  maxPage?: number,
): PageRange[] {
  const normalized = ranges
    .map((range) => ({
      startPage: Math.max(
        1,
        Math.min(range.startPage, maxPage ?? range.startPage),
      ),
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
  if (!merged.length)
    return { startPage: 1, endPage: 1, pageRanges: [] as PageRange[] };
  return {
    startPage: merged[0].startPage,
    endPage: merged[merged.length - 1].endPage,
    pageRanges: merged,
  };
}

export function uncoveredPagesOf(
  categories: Pick<IndexedCategory, "pageRanges">[],
  pageCount: number,
): number[] {
  const covered = new Set<number>();
  for (const category of categories) {
    for (const range of category.pageRanges) {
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
): IndexedCategory {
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
    reviewReasons,
  };
}

export function normalizeDraft(
  raw: Partial<PolicyIndexDraft>,
  fallbackPageCount: number,
): PolicyIndexDraft {
  const pageCount = Math.max(1, raw.pageCount ?? fallbackPageCount);
  const categories: IndexedCategory[] = (raw.categories ?? []).map(
    (category) => {
      const rawRanges =
        Array.isArray(category.pageRanges) && category.pageRanges.length
          ? category.pageRanges
          : category.startPage && category.endPage
            ? [{ startPage: category.startPage, endPage: category.endPage }]
            : [{ startPage: 1, endPage: pageCount }];
      const bounds = rangeBounds(mergePageRanges(rawRanges, pageCount));
      return {
        id: category.id,
        title: category.title,
        canonicalTopic: category.canonicalTopic,
        description: category.description,
        startPage: bounds.startPage,
        endPage: bounds.endPage,
        pageRanges: bounds.pageRanges.length
          ? bounds.pageRanges
          : [{ startPage: bounds.startPage, endPage: bounds.endPage }],
        headings: Array.isArray(category.headings) ? category.headings : [],
        reviewReasons: Array.isArray(category.reviewReasons)
          ? category.reviewReasons
          : [],
      };
    },
  );

  return {
    title: raw.title ?? "Policy document",
    description: raw.description ?? "",
    strategy: raw.strategy,
    pageCount,
    tocDetected: raw.tocDetected,
    tocPages: raw.tocPages,
    categories,
    unassignedPages: Array.isArray(raw.unassignedPages)
      ? raw.unassignedPages
      : [],
  };
}

export function editCategoryDraft(
  draft: PolicyIndexDraft,
  edit: DraftEdit,
  pageCount: number,
  allHeadings: CategoryHeading[],
  limit: number,
  invalidEdit: (message: string) => Error,
): PolicyIndexDraft {
  const next = normalizeDraft(draft, pageCount);

  if (edit.type === "collection") {
    return { ...next, title: edit.title, description: edit.description };
  }

  if (edit.type === "add") {
    if (next.categories.length >= limit) {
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
    const categories = [...next.categories, created].sort(
      (a, b) => a.startPage - b.startPage || a.endPage - b.endPage,
    );
    return {
      ...next,
      categories,
      unassignedPages: uncoveredPagesOf(categories, pageCount),
    };
  }

  const index = next.categories.findIndex(
    (item) => item.id === edit.categoryId,
  );
  if (index === -1) throw invalidEdit("Policy category not found.");
  const category = next.categories[index];

  if (edit.type === "rename") {
    const pageRanges = edit.pageRanges
      ? mergePageRanges(edit.pageRanges, pageCount)
      : category.pageRanges;
    if (!pageRanges.length) {
      throw invalidEdit(`Page bounds must sit within pages 1–${pageCount}.`);
    }
    const bounds = rangeBounds(pageRanges);
    const updated: IndexedCategory = {
      ...category,
      title: edit.title,
      canonicalTopic: edit.topic,
      description: edit.description,
      startPage: bounds.startPage,
      endPage: bounds.endPage,
      pageRanges: bounds.pageRanges,
      headings: filterHeadingsForRanges(allHeadings, bounds.pageRanges),
    };
    const categories = next.categories
      .map((item, i) => (i === index ? updated : item))
      .sort((a, b) => a.startPage - b.startPage || a.endPage - b.endPage);
    return {
      ...next,
      categories,
      unassignedPages: uncoveredPagesOf(categories, pageCount),
    };
  }

  if (edit.type === "remove") {
    if (next.categories.length <= 1) {
      throw invalidEdit("Keep at least one category in the policy collection.");
    }
    const categories = next.categories.filter(
      (item) => item.id !== category.id,
    );
    return {
      ...next,
      categories,
      unassignedPages: uncoveredPagesOf(categories, pageCount),
    };
  }

  if (edit.type === "merge") {
    const target = next.categories.find((item) => item.id === edit.targetId);
    if (!target || target.id === category.id) {
      throw invalidEdit("Choose a different category to merge.");
    }
    const mergedRanges = mergePageRanges(
      [...category.pageRanges, ...target.pageRanges],
      pageCount,
    );
    const bounds = rangeBounds(mergedRanges);
    const updated: IndexedCategory = {
      ...category,
      startPage: bounds.startPage,
      endPage: bounds.endPage,
      pageRanges: bounds.pageRanges,
      headings: filterHeadingsForRanges(allHeadings, bounds.pageRanges),
      reviewReasons: orderedStrings([
        ...category.reviewReasons,
        ...target.reviewReasons,
      ]),
    };
    const categories = next.categories
      .filter((item) => item.id !== target.id)
      .map((item) => (item.id === category.id ? updated : item))
      .sort((a, b) => a.startPage - b.startPage || a.endPage - b.endPage);
    return {
      ...next,
      categories,
      unassignedPages: uncoveredPagesOf(categories, pageCount),
    };
  }

  if (edit.type === "split") {
    if (next.categories.length >= limit) {
      throw invalidEdit("The category limit has been reached.");
    }
    const before: PageRange[] = [];
    const after: PageRange[] = [];
    for (const range of category.pageRanges) {
      if (range.endPage < edit.splitPage) before.push(range);
      else if (range.startPage >= edit.splitPage) after.push(range);
      else {
        before.push({
          startPage: range.startPage,
          endPage: edit.splitPage - 1,
        });
        after.push({ startPage: edit.splitPage, endPage: range.endPage });
      }
    }
    if (!before.length || !after.length) {
      throw invalidEdit(
        `Choose a split page strictly inside pages ${category.startPage + 1}–${category.endPage}.`,
      );
    }
    const firstBounds = rangeBounds(before);
    const first: IndexedCategory = {
      ...category,
      startPage: firstBounds.startPage,
      endPage: firstBounds.endPage,
      pageRanges: firstBounds.pageRanges,
      headings: filterHeadingsForRanges(allHeadings, firstBounds.pageRanges),
    };
    const second = makeCategory(edit.title, after, allHeadings);
    const categories = [
      ...next.categories.filter((item) => item.id !== category.id),
      first,
      second,
    ].sort((a, b) => a.startPage - b.startPage || a.endPage - b.endPage);
    return {
      ...next,
      categories,
      unassignedPages: uncoveredPagesOf(categories, pageCount),
    };
  }

  return next;
}

function orderedStrings(values: string[]) {
  return [...new Set(values)].slice(0, 12);
}
