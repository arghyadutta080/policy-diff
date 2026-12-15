"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Clock, Search } from "lucide-react";
import type { PolicyLibrary as Library } from "@policydiff/contracts";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { formatPageRanges } from "@/features/documents/page-format";

export function PolicyLibrary() {
  const [offset, setOffset] = useState(0);
  const [query, setQuery] = useState("");
  const library = useQuery({
    queryKey: ["policy-library", offset],
    queryFn: ({ signal }) =>
      api<Library>(`/policy-index/library?offset=${offset}`, { signal }),
  });

  const normalized = query.trim().toLowerCase();
  const collections = (library.data?.collections ?? []).filter((col) => {
    if (!normalized) return true;
    return (
      col.title.toLowerCase().includes(normalized) ||
      col.documentName.toLowerCase().includes(normalized) ||
      col.categories.some((cat) => cat.title.toLowerCase().includes(normalized))
    );
  });

  const amendments = (library.data?.amendments ?? []).filter((am) => {
    if (!normalized) return true;
    return (
      am.title.toLowerCase().includes(normalized) ||
      am.topics.some((t) => t.toLowerCase().includes(normalized))
    );
  });

  return (
    <div className="mb-8 space-y-5">
      <section className="rounded-2xl bg-[#162d6b] px-6 py-5 text-white shadow-sm">
        <span className="block text-[11px] font-semibold uppercase tracking-[0.12em] text-blue-200">
          Personal knowledge vault
        </span>
        <h2 className="mt-1 mb-1 text-xl font-bold text-white sm:text-2xl">
          Your policies, organized by meaning
        </h2>
        <p className="mb-0 text-sm text-blue-100">
          Search individual policies even when they originate in a single
          handbook.
        </p>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search policy categories or documents…"
            className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400"
          />
        </div>
        {library.data && (
          <span className="text-xs font-medium text-slate-500">
            {library.data.collections.length} collection
            {library.data.collections.length === 1 ? "" : "s"} ·{" "}
            {library.data.amendments.length} pending amendment
            {library.data.amendments.length === 1 ? "" : "s"}
          </span>
        )}
      </div>

      {library.isPending && <p role="status">Loading policy vault…</p>}
      {library.error && <p role="alert">{library.error.message}</p>}

      {library.data &&
        !library.data.collections.length &&
        !library.data.amendments.length && (
          <section className="card">
            <p className="mb-0 text-sm text-slate-500">
              Indexed policy categories and confirmed amendments will appear
              here once you approve a document below.
            </p>
          </section>
        )}

      <div className="space-y-5">
        {collections.map((collection) => {
          const matchingCategories = normalized
            ? collection.categories.filter(
                (cat) =>
                  cat.title.toLowerCase().includes(normalized) ||
                  collection.title.toLowerCase().includes(normalized) ||
                  collection.documentName.toLowerCase().includes(normalized),
              )
            : collection.categories;

          return (
            <article
              className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs"
              key={collection.id}
            >
              <div className="flex flex-wrap items-center gap-2.5">
                <h3 className="mb-0 text-lg font-bold text-slate-900">
                  {collection.documentName}
                </h3>
                {collection.pageCount !== null && (
                  <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                    {collection.pageCount} pages
                  </span>
                )}
                <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                  {collection.categories.length} categor
                  {collection.categories.length === 1 ? "y" : "ies"}
                </span>
              </div>

              <p className="mt-1.5 mb-4 text-xs text-slate-500">
                Original bundle retained · Category index ready ·{" "}
                <Link
                  href={`/documents/${collection.documentId}`}
                  className="font-medium text-blue-700 hover:underline"
                >
                  View source document
                </Link>
              </p>

              <div className="space-y-2.5">
                {matchingCategories.map((category) => (
                  <Link
                    key={category.id}
                    href={`/documents/${collection.documentId}/review?category=${category.id}`}
                    className="grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1.4fr)_minmax(150px,1fr)_auto] items-center gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 px-4 py-3.5 transition-colors hover:border-blue-300 hover:bg-blue-50/40"
                  >
                    <div className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-slate-900">
                        {category.title}
                      </span>
                      {category.headingsCount > 0 && (
                        <span className="mt-0.5 block text-[11px] text-slate-500">
                          {category.headingsCount} detected heading
                          {category.headingsCount === 1 ? "" : "s"}
                        </span>
                      )}
                    </div>
                    <span className="hidden sm:block text-xs font-medium text-slate-500">
                      {formatPageRanges(category.pageRanges)}
                    </span>
                    <span className="text-xs font-semibold text-blue-600">
                      Indexed
                    </span>
                    <span className="col-span-2 sm:hidden text-xs font-medium text-slate-500">
                      {formatPageRanges(category.pageRanges)}
                    </span>
                  </Link>
                ))}
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-5 border-t border-slate-100 pt-3.5 text-xs font-semibold text-blue-700">
                <Link
                  href={`/documents/${collection.documentId}/review`}
                  className="hover:underline"
                >
                  Review category boundaries
                </Link>
                <Link
                  href={`/documents/${collection.documentId}`}
                  className="hover:underline"
                >
                  Open original PDF extraction
                </Link>
              </div>
            </article>
          );
        })}

        {amendments.map((amendment) => (
          <article
            className="rounded-2xl border border-amber-200 bg-amber-50/40 p-5"
            key={amendment.id}
          >
            <div className="mb-2 flex items-start justify-between gap-2">
              <h3 className="mb-0 min-w-0 flex-1 text-base font-bold">
                <Link
                  className="text-blue-700 hover:underline break-words"
                  href={`/documents/${amendment.documentId}/review`}
                >
                  {amendment.title}
                </Link>
              </h3>
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-200 bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-900">
                <Clock className="h-3 w-3" aria-hidden="true" />
                Pending match
              </span>
            </div>
            <p className="mt-1 mb-2 text-xs text-slate-600">
              Awaiting policy matching in Milestone 5
            </p>
            {amendment.topics.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {amendment.topics.slice(0, 6).map((topic) => (
                  <span
                    key={topic}
                    className="rounded bg-white px-2.5 py-0.5 text-xs font-medium text-slate-700 border border-amber-200/80"
                  >
                    {topic}
                  </span>
                ))}
              </div>
            )}
          </article>
        ))}
      </div>

      {(offset > 0 ||
        library.data?.collections.length === 20 ||
        library.data?.amendments.length === 20) && (
        <div className="flex gap-2">
          {offset > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setOffset(Math.max(0, offset - 20))}
            >
              Previous library page
            </Button>
          )}
          {(library.data?.collections.length === 20 ||
            library.data?.amendments.length === 20) && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setOffset(offset + 20)}
            >
              Next library page
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
