"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BookOpen,
  Eye,
  EyeOff,
  FileText,
  Lock,
  Unlock,
  X,
} from "lucide-react";
import type { IndexedCategory } from "@policydiff/contracts";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import {
  expandPageRanges,
  formatPageRanges,
} from "@/features/documents/page-format";
import { PdfViewer } from "./pdf-viewer";

export function PolicyReaderPreview({
  documentId,
  totalDocumentPages,
  category,
  targetPage,
  onClearCategory,
}: {
  documentId: string;
  totalDocumentPages: number | null;
  category: IndexedCategory | null;
  targetPage: number | null;
  onClearCategory?: () => void;
}) {
  const [visible, setVisible] = useState(false);
  const [unbounded, setUnbounded] = useState(false);
  const [position, setPosition] = useState<{
    key: string;
    page: number;
  } | null>(null);
  const [count, setCount] = useState(totalDocumentPages ?? 1);
  const [zoom, setZoom] = useState<number | null>(null);

  const show = visible || category !== null || targetPage !== null;

  const signed = useQuery({
    queryKey: ["policy-index-preview", documentId],
    enabled: show,
    staleTime: 4 * 60_000,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: ({ signal }) =>
      api<{ url: string }>(`/files/${documentId}/read-url`, { signal }),
  });

  const allowedPages = useMemo(() => {
    if (!category) return [] as number[];
    const ranges = category.pageRanges.length
      ? category.pageRanges
      : [{ startPage: category.startPage, endPage: category.endPage }];
    return expandPageRanges(ranges).filter(
      (page) => page >= 1 && page <= count,
    );
  }, [category, count]);

  const strictBounded = Boolean(category && allowedPages.length && !unbounded);
  const selectionKey = `${category?.id ?? "all"}:${targetPage ?? ""}:${strictBounded ? "bounded" : "full"}`;

  const defaultPage = useMemo(() => {
    if (strictBounded) {
      if (targetPage && allowedPages.includes(targetPage)) return targetPage;
      return allowedPages[0] ?? 1;
    }
    if (targetPage && targetPage >= 1 && targetPage <= count) return targetPage;
    if (allowedPages.length) return allowedPages[0];
    return 1;
  }, [strictBounded, targetPage, allowedPages, count]);

  const current = position?.key === selectionKey ? position.page : defaultPage;
  const setPage = (page: number) => setPosition({ key: selectionKey, page });

  const boundedIndex = strictBounded ? allowedPages.indexOf(current) : -1;
  const canPrev = strictBounded ? boundedIndex > 0 : current > 1;
  const canNext = strictBounded
    ? boundedIndex >= 0 && boundedIndex < allowedPages.length - 1
    : current < count;

  const stepPrev = () => {
    if (!canPrev) return;
    setPage(strictBounded ? allowedPages[boundedIndex - 1] : current - 1);
  };
  const stepNext = () => {
    if (!canNext) return;
    setPage(strictBounded ? allowedPages[boundedIndex + 1] : current + 1);
  };

  return (
    <section className="card min-w-0 lg:sticky lg:top-20">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FileText className="h-4 w-4 text-blue-700" aria-hidden="true" />
          <h2 className="mb-0">
            {category ? "Bounded policy reader" : "Original PDF reader"}
          </h2>
        </div>
        <div className="flex items-center gap-2">
          {category && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setUnbounded((prev) => !prev)}
            >
              {strictBounded ? (
                <>
                  <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                  Full PDF
                </>
              ) : (
                <>
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  Lock bounds
                </>
              )}
            </Button>
          )}
          {show ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setVisible(false);
                setUnbounded(false);
                onClearCategory?.();
              }}
            >
              <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
              Hide preview
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setVisible(true)}
            >
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              Preview PDF
            </Button>
          )}
        </div>
      </div>

      {!show && (
        <p className="mb-0 text-sm text-slate-500">
          Select any policy category to read its exact pages strictly bounded in
          the original PDF.
        </p>
      )}

      {category && (
        <div className="mb-3 rounded-lg border border-blue-200 bg-blue-50/60 p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-900">
                <BookOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{category.title}</span>
              </div>
              <p className="mt-0.5 mb-0 text-xs text-slate-600">
                {strictBounded
                  ? `Bounded to ${formatPageRanges(
                      category.pageRanges.length
                        ? category.pageRanges
                        : [
                            {
                              startPage: category.startPage,
                              endPage: category.endPage,
                            },
                          ],
                    )}`
                  : `Showing full PDF (category bounds: ${formatPageRanges(
                      category.pageRanges.length
                        ? category.pageRanges
                        : [
                            {
                              startPage: category.startPage,
                              endPage: category.endPage,
                            },
                          ],
                      false,
                    )})`}
              </p>
            </div>
            {onClearCategory && (
              <button
                type="button"
                aria-label="Clear selected category"
                onClick={onClearCategory}
                className="rounded p-0.5 text-slate-500 hover:bg-white hover:text-slate-800"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {strictBounded && allowedPages.length > 1 && allowedPages.length <= 24 && (
            <div className="mt-2.5 flex flex-wrap gap-1">
              {allowedPages.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPage(p)}
                  className={`rounded px-2 py-0.5 text-xs font-semibold tabular-nums transition-colors ${
                    p === current
                      ? "bg-blue-700 text-white"
                      : "border border-blue-200 bg-white text-blue-800 hover:bg-blue-100"
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {show && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              disabled={!canPrev}
              onClick={stepPrev}
            >
              Previous
            </Button>
            <span className="px-1.5 text-xs font-medium text-slate-600">
              {strictBounded
                ? `PDF Page ${current} (${boundedIndex + 1} of ${allowedPages.length} in bounds)`
                : `Page ${current} of ${count}`}
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={!canNext}
              onClick={stepNext}
            >
              Next
            </Button>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              aria-label="Zoom out"
              onClick={() => setZoom(Math.max(0.3, (zoom ?? 1) - 0.25))}
            >
              −
            </Button>
            <Button
              size="sm"
              variant="outline"
              aria-label="Zoom in"
              onClick={() => setZoom(Math.min(3, (zoom ?? 1) + 0.25))}
            >
              +
            </Button>
            <Button size="sm" variant="outline" onClick={() => setZoom(null)}>
              Fit width
            </Button>
          </div>
        </div>
      )}

      {show && signed.isPending && (
        <div
          role="status"
          className="flex min-h-[520px] items-center justify-center rounded-lg border border-slate-200 bg-slate-100 text-sm text-slate-600"
        >
          Opening private preview…
        </div>
      )}

      {signed.error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-4">
          <p role="alert" className="mt-0 mb-3">
            {signed.error.message}
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void signed.refetch()}
          >
            Refresh preview
          </Button>
        </div>
      )}

      {signed.data && show && (
        <PdfViewer
          url={signed.data.url}
          page={current}
          zoom={zoom}
          highlight={null}
          onPageCount={setCount}
          refresh={() => void signed.refetch()}
        />
      )}
    </section>
  );
}
