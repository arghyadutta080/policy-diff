"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import type { SourceBlock } from "@policydiff/contracts";
import { Button } from "@/components/ui/button";

export function PdfViewer({
  url,
  page,
  zoom,
  highlight,
  onPageCount,
  refresh,
}: {
  url: string;
  page: number;
  zoom: number | null;
  highlight: Pick<SourceBlock, "items"> | null;
  onPageCount: (count: number) => void;
  refresh: () => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const onPageCountRef = useRef(onPageCount);
  onPageCountRef.current = onPageCount;

  const [width, setWidth] = useState(0);
  const [loaded, setLoaded] = useState<{
    url: string;
    pdf: PDFDocumentProxy;
  } | null>(null);
  const [drawn, setDrawn] = useState<{ key: string; page: number } | null>(
    null,
  );
  const [error, setError] = useState("");
  const renderKey = `${url}:${page}:${zoom}:${width}`;

  useEffect(() => {
    const element = frame.current;
    if (!element) return;

    let rafId = 0;
    const observer = new ResizeObserver((entries) => {
      const nextWidth = Math.floor(entries[0].contentRect.width);
      if (nextWidth <= 0) return;
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        setWidth((prev) =>
          prev === 0 || Math.abs(prev - nextWidth) >= 4 ? nextWidth : prev,
        );
      });
    });
    observer.observe(element);
    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let destroy: (() => Promise<void>) | undefined;

    void (async () => {
      try {
        const { getDocument, GlobalWorkerOptions } = await import("pdfjs-dist");
        if (cancelled) return;
        GlobalWorkerOptions.workerSrc = new URL(
          "pdfjs-dist/build/pdf.worker.min.mjs",
          import.meta.url,
        ).toString();
        const task = getDocument({
          url,
          maxImageSize: 16_000_000,
          useWasm: false,
        });
        destroy = () => task.destroy();
        const pdf = await task.promise;
        if (cancelled) return;
        onPageCountRef.current(pdf.numPages);
        setLoaded({ url, pdf });
        setError("");
      } catch {
        if (!cancelled) {
          setError(
            "Could not open the original PDF. Refresh its private link to try again.",
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      void destroy?.().catch(() => {});
    };
  }, [url]);

  useEffect(() => {
    const target = canvas.current;
    if (!target || !loaded || loaded.url !== url || !width) return;

    let cancelled = false;
    let task: RenderTask | undefined;
    const buffer = document.createElement("canvas");

    void (async () => {
      try {
        const original = await loaded.pdf.getPage(page);
        if (cancelled) return;
        const base = original.getViewport({ scale: 1 });
        // Account for stage border (2px) + padding (24px) so fit-width avoids horizontal overflow.
        const scale = Math.min(
          zoom ?? Math.max(0.25, (width - 32) / base.width),
          3000 / Math.max(base.width, base.height),
        );
        const viewport = original.getViewport({ scale });
        const ratio = Math.min(
          devicePixelRatio || 1,
          2,
          Math.sqrt(8_000_000 / (viewport.width * viewport.height)),
        );
        buffer.width = Math.max(1, Math.floor(viewport.width * ratio));
        buffer.height = Math.max(1, Math.floor(viewport.height * ratio));

        task = original.render({
          canvas: buffer,
          viewport,
          transform: [ratio, 0, 0, ratio, 0, 0],
          annotationMode: 0,
        });
        await task.promise;
        if (cancelled) return;

        // Commit dimensions and bitmap atomically so previous canvas stays stable while rendering.
        target.width = buffer.width;
        target.height = buffer.height;
        target.style.width = `${viewport.width}px`;
        target.style.height = `${viewport.height}px`;
        const context = target.getContext("2d");
        context?.drawImage(buffer, 0, 0);

        setDrawn({ key: renderKey, page });
        setError("");
      } catch (err) {
        const isCancel =
          err instanceof Error && err.name === "RenderingCancelledException";
        if (!cancelled && !isCancel) {
          setError(
            "Could not render this page. Refresh its private link to try again.",
          );
        }
      } finally {
        buffer.width = 0;
        buffer.height = 0;
      }
    })();

    return () => {
      cancelled = true;
      task?.cancel();
      buffer.width = 0;
      buffer.height = 0;
    };
  }, [loaded, url, page, zoom, width, renderKey]);

  const hasCanvas = drawn !== null;
  const rendering = (!loaded || drawn?.key !== renderKey) && !error;

  return (
    <div ref={frame} className="min-w-0">
      {error && (
        <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-4">
          <p role="alert" className="mt-0 mb-3">
            {error}
          </p>
          <Button variant="outline" size="sm" onClick={refresh}>
            Refresh preview link
          </Button>
        </div>
      )}

      <div className="relative">
        {hasCanvas && rendering && (
          <div
            role="status"
            className="pointer-events-none absolute right-3 top-3 z-10 rounded-full border border-slate-200 bg-white/95 px-3 py-1 text-xs font-medium text-slate-600 shadow-sm"
          >
            Rendering page {page}…
          </div>
        )}

        <div className="min-h-[520px] overflow-auto rounded-lg border border-slate-200 bg-slate-100 p-3">
          {!hasCanvas && !error && (
            <div
              role="status"
              className="flex min-h-[490px] items-center justify-center text-sm text-slate-600"
            >
              Loading PDF page {page}…
            </div>
          )}

          <div
            className={`relative mx-auto w-fit shadow-sm transition-opacity duration-150 ${
              rendering ? "opacity-75" : "opacity-100"
            }`}
            style={{
              display: hasCanvas ? "block" : "none",
            }}
          >
            <canvas
              ref={canvas}
              className="block max-w-none bg-white"
              aria-label={`Original PDF page ${page}`}
            />
            {hasCanvas && drawn.page === page && highlight && (
              <div
                className="pointer-events-none absolute inset-0"
                aria-hidden="true"
              >
                {highlight.items.map(
                  (item) =>
                    item.quad && (
                      <div
                        key={item.id}
                        className="absolute inset-0 bg-amber-400/40 ring-1 ring-amber-500/40"
                        style={{
                          clipPath: `polygon(${item.quad
                            .map(([x, y]) => `${x * 100}% ${y * 100}%`)
                            .join(",")})`,
                        }}
                      />
                    ),
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
