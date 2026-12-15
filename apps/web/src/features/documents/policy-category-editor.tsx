"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  Layers,
  Pencil,
  Plus,
  Scissors,
  Trash2,
} from "lucide-react";
import type {
  DraftEdit,
  IndexedCategory,
  PolicyIndexDraft,
} from "@policydiff/contracts";
import { Button } from "@/components/ui/button";
import {
  formatPageNumbers,
  formatPageRanges,
} from "@/features/documents/page-format";

const inputClass =
  "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900";

function CategoryEditForm({
  category,
  pageCount,
  disabled,
  save,
  onDirtyChange,
}: {
  category: IndexedCategory;
  pageCount: number;
  disabled: boolean;
  save: (edit: DraftEdit) => Promise<boolean>;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [title, setTitle] = useState(category.title);
  const [topic, setTopic] = useState(category.canonicalTopic);
  const [description, setDescription] = useState(category.description);
  const [startPage, setStartPage] = useState(String(category.startPage));
  const [endPage, setEndPage] = useState(String(category.endPage));

  const parsedStart = Number(startPage);
  const parsedEnd = Number(endPage);
  const boundsChanged =
    parsedStart !== category.startPage || parsedEnd !== category.endPage;
  const isDirty =
    title !== category.title ||
    topic !== category.canonicalTopic ||
    description !== category.description ||
    boundsChanged;

  useEffect(() => {
    onDirtyChange(isDirty);
    return () => onDirtyChange(false);
  }, [isDirty, onDirtyChange]);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save({
      type: "rename",
      categoryId: category.id,
      title,
      topic,
      description,
      pageRanges: boundsChanged
        ? [{ startPage: parsedStart, endPage: parsedEnd }]
        : undefined,
    });
  }

  return (
    <form
      onSubmit={onSubmit}
      className="mt-3 grid gap-3 rounded-lg border border-slate-200 bg-slate-50/80 p-3.5"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="mb-0 text-xs font-medium text-slate-700">
          Category title
          <input
            className={`${inputClass} mt-1`}
            required
            maxLength={160}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <label className="mb-0 text-xs font-medium text-slate-700">
          Topic label
          <input
            className={`${inputClass} mt-1`}
            required
            maxLength={160}
            value={topic}
            onChange={(event) => setTopic(event.target.value)}
          />
        </label>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="mb-0 text-xs font-medium text-slate-700">
          Start page (lower bound)
          <input
            type="number"
            min={1}
            max={pageCount}
            required
            className={`${inputClass} mt-1`}
            value={startPage}
            onChange={(event) => setStartPage(event.target.value)}
          />
        </label>
        <label className="mb-0 text-xs font-medium text-slate-700">
          End page (upper bound)
          <input
            type="number"
            min={1}
            max={pageCount}
            required
            className={`${inputClass} mt-1`}
            value={endPage}
            onChange={(event) => setEndPage(event.target.value)}
          />
        </label>
      </div>

      <label className="mb-0 text-xs font-medium text-slate-700">
        Summary
        <textarea
          rows={2}
          maxLength={600}
          className={`${inputClass} mt-1`}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </label>

      <div className="flex items-center justify-between gap-2">
        {isDirty ? (
          <span className="text-xs font-medium text-amber-800">
            Unsaved changes
          </span>
        ) : (
          <span />
        )}
        <Button size="sm" variant="outline" disabled={disabled || !isDirty}>
          Save category changes
        </Button>
      </div>
    </form>
  );
}

export function PolicyCategoryEditor({
  draft,
  version,
  pageCount,
  editable,
  approved,
  standalone,
  busy,
  selectedId,
  onSelectCategory,
  onSelectPage,
  edit,
}: {
  draft: PolicyIndexDraft;
  version: number;
  pageCount: number;
  editable: boolean;
  approved: boolean;
  standalone: boolean;
  busy: boolean;
  selectedId: string | null;
  onSelectCategory: (categoryId: string) => void;
  onSelectPage: (page: number) => void;
  edit: (operation: DraftEdit) => Promise<boolean>;
}) {
  const [editingCollection, setEditingCollection] = useState(false);
  const [collectionTitle, setCollectionTitle] = useState(draft.title);
  const [collectionDescription, setCollectionDescription] = useState(
    draft.description,
  );
  const [editingCategory, setEditingCategory] = useState(false);
  const [splitPage, setSplitPage] = useState("");
  const [splitTitle, setSplitTitle] = useState("");
  const [mergeTarget, setMergeTarget] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newStart, setNewStart] = useState("1");
  const [newEnd, setNewEnd] = useState(String(pageCount));
  const [dirtyForm, setDirtyForm] = useState(false);

  const selected =
    draft.categories.find((c) => c.id === selectedId) ??
    draft.categories[0] ??
    null;

  useEffect(() => {
    if (!dirtyForm) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirtyForm]);

  const strategyLabel =
    draft.strategy === "TOC"
      ? draft.tocPages?.length
        ? `Indexed from Table of Contents (${formatPageNumbers(draft.tocPages)})`
        : "Indexed from Table of Contents"
      : draft.strategy === "HEADINGS"
        ? "Indexed from detected document headings"
        : draft.strategy === "STANDALONE"
          ? "Single policy scope"
          : null;

  return (
    <section className="card">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Layers className="h-5 w-5 text-blue-700" aria-hidden="true" />
            <h2 className="mb-0 text-lg font-bold text-slate-900">
              {draft.title}
            </h2>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
              {pageCount} pages
            </span>
            <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-800">
              {draft.categories.length} categor
              {draft.categories.length === 1 ? "y" : "ies"}
            </span>
          </div>
          {strategyLabel && (
            <p className="mt-1 mb-0 text-xs font-medium text-slate-500">
              {strategyLabel} · v{version}
            </p>
          )}
          {draft.description && (
            <p className="mt-2 mb-0 text-sm text-slate-600">
              {draft.description}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2">
          {editable && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setEditingCollection((prev) => !prev)}
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              {editingCollection ? "Close" : "Edit collection"}
            </Button>
          )}
          {editable && !standalone && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setShowAdd((prev) => !prev)}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add category
            </Button>
          )}
        </div>
      </div>

      {editable && editingCollection && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void edit({
              type: "collection",
              title: collectionTitle,
              description: collectionDescription,
            }).then((ok) => {
              if (ok) setEditingCollection(false);
            });
          }}
          className="mb-4 grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5"
        >
          <label className="mb-0 text-xs font-medium text-slate-700">
            Collection name
            <input
              className={`${inputClass} mt-1`}
              required
              maxLength={160}
              value={collectionTitle}
              onChange={(event) => setCollectionTitle(event.target.value)}
            />
          </label>
          <label className="mb-0 text-xs font-medium text-slate-700">
            Description
            <textarea
              rows={2}
              maxLength={600}
              className={`${inputClass} mt-1`}
              value={collectionDescription}
              onChange={(event) => setCollectionDescription(event.target.value)}
            />
          </label>
          <div className="flex justify-end">
            <Button size="sm" disabled={busy}>
              Save collection
            </Button>
          </div>
        </form>
      )}

      {editable && showAdd && !standalone && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void edit({
              type: "add",
              title: newTitle,
              startPage: Number(newStart),
              endPage: Number(newEnd),
            }).then((ok) => {
              if (ok) {
                setShowAdd(false);
                setNewTitle("");
              }
            });
          }}
          className="mb-4 grid gap-3 rounded-xl border border-blue-200 bg-blue-50/40 p-3.5 sm:grid-cols-[1fr_110px_110px_auto] items-end"
        >
          <label className="mb-0 text-xs font-medium text-slate-700">
            New category title
            <input
              className={`${inputClass} mt-1`}
              required
              placeholder="e.g. Leave Policy"
              maxLength={160}
              value={newTitle}
              onChange={(event) => setNewTitle(event.target.value)}
            />
          </label>
          <label className="mb-0 text-xs font-medium text-slate-700">
            Start page
            <input
              type="number"
              min={1}
              max={pageCount}
              required
              className={`${inputClass} mt-1`}
              value={newStart}
              onChange={(event) => setNewStart(event.target.value)}
            />
          </label>
          <label className="mb-0 text-xs font-medium text-slate-700">
            End page
            <input
              type="number"
              min={1}
              max={pageCount}
              required
              className={`${inputClass} mt-1`}
              value={newEnd}
              onChange={(event) => setNewEnd(event.target.value)}
            />
          </label>
          <Button size="sm" disabled={busy || !newTitle.trim()}>
            Add
          </Button>
        </form>
      )}

      <div className="space-y-2.5">
        {draft.categories.map((category) => {
          const isSelected = selected?.id === category.id;
          const ranges = category.pageRanges.length
            ? category.pageRanges
            : [{ startPage: category.startPage, endPage: category.endPage }];
          return (
            <article
              key={category.id}
              className={`rounded-xl border transition-all ${
                isSelected
                  ? "border-blue-500 bg-blue-50/25 shadow-xs"
                  : "border-slate-200 bg-slate-50/60 hover:border-blue-300 hover:bg-slate-50"
              }`}
            >
              <button
                type="button"
                className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left"
                onClick={() => onSelectCategory(category.id)}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span className="text-sm font-semibold text-slate-900">
                      {category.title}
                    </span>
                    <span className="text-xs font-medium text-slate-500">
                      {formatPageRanges(ranges)}
                    </span>
                  </div>
                  {category.description && (
                    <p className="mt-1 mb-0 text-xs leading-relaxed text-slate-600 line-clamp-2">
                      {category.description}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <span
                    className={`text-xs font-semibold ${
                      approved ? "text-emerald-700" : "text-blue-700"
                    }`}
                  >
                    {approved ? "Indexed" : isSelected ? "Reading" : "Preview"}
                  </span>
                  {isSelected ? (
                    <ChevronUp className="h-4 w-4 text-blue-700" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-slate-400" aria-hidden="true" />
                  )}
                </div>
              </button>

              {isSelected && (
                <div className="border-t border-slate-200/80 bg-white/80 px-4 py-3 rounded-b-xl space-y-3">
                  {category.headings.length > 0 && (
                    <div>
                      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                        Detected sections in {formatPageRanges(ranges, false)}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {category.headings.map((heading, index) => (
                          <button
                            key={`${heading.pageNumber}-${heading.title}-${index}`}
                            type="button"
                            onClick={() => onSelectPage(heading.pageNumber)}
                            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-left text-xs text-slate-800 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-900"
                          >
                            <span>{heading.title}</span>
                            <span className="text-[11px] font-medium text-slate-500">
                              p.{heading.pageNumber}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {editable && (
                    <div className="pt-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setEditingCategory((prev) => !prev)}
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          {editingCategory
                            ? "Hide boundary editor"
                            : "Adjust bounds & title"}
                        </Button>

                        {!standalone && draft.categories.length > 1 && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() =>
                              void edit({
                                type: "remove",
                                categoryId: category.id,
                              })
                            }
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Remove
                          </Button>
                        )}
                      </div>

                      {editingCategory && (
                        <>
                          <CategoryEditForm
                            key={`${category.id}-${version}`}
                            category={category}
                            pageCount={pageCount}
                            disabled={busy}
                            save={edit}
                            onDirtyChange={setDirtyForm}
                          />

                          {!standalone &&
                            category.endPage > category.startPage && (
                              <form
                                onSubmit={(event) => {
                                  event.preventDefault();
                                  void edit({
                                    type: "split",
                                    categoryId: category.id,
                                    title: splitTitle,
                                    splitPage: Number(splitPage),
                                  }).then((ok) => {
                                    if (ok) {
                                      setSplitTitle("");
                                      setSplitPage("");
                                    }
                                  });
                                }}
                                className="mt-3 grid gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-[1fr_130px_auto] items-end"
                              >
                                <label className="mb-0 text-xs font-medium text-slate-700">
                                  Split category name
                                  <input
                                    className={`${inputClass} mt-1`}
                                    placeholder="New policy title"
                                    maxLength={160}
                                    required
                                    value={splitTitle}
                                    onChange={(event) =>
                                      setSplitTitle(event.target.value)
                                    }
                                  />
                                </label>
                                <label className="mb-0 text-xs font-medium text-slate-700">
                                  Starts on page
                                  <input
                                    type="number"
                                    min={category.startPage + 1}
                                    max={category.endPage}
                                    required
                                    className={`${inputClass} mt-1`}
                                    value={splitPage}
                                    onChange={(event) =>
                                      setSplitPage(event.target.value)
                                    }
                                  />
                                </label>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={busy}
                                >
                                  <Scissors
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                  Split
                                </Button>
                              </form>
                            )}

                          {!standalone && draft.categories.length > 1 && (
                            <div className="mt-3 flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                              <label className="mb-0 flex-1 min-w-[200px] text-xs font-medium text-slate-700">
                                Merge into another category
                                <select
                                  className={`${inputClass} mt-1`}
                                  value={mergeTarget}
                                  onChange={(event) =>
                                    setMergeTarget(event.target.value)
                                  }
                                >
                                  <option value="">Choose category…</option>
                                  {draft.categories
                                    .filter((entry) => entry.id !== category.id)
                                    .map((entry) => (
                                      <option key={entry.id} value={entry.id}>
                                        {entry.title} (
                                        {formatPageRanges(entry.pageRanges, false)}
                                        )
                                      </option>
                                    ))}
                                </select>
                              </label>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={busy || !mergeTarget}
                                onClick={() =>
                                  void edit({
                                    type: "merge",
                                    categoryId: mergeTarget,
                                    targetId: category.id,
                                  }).then((ok) => {
                                    if (ok) setMergeTarget("");
                                  })
                                }
                              >
                                Merge & absorb
                              </Button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>

      {draft.unassignedPages.length > 0 && (
        <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
          <span className="font-semibold text-slate-800">
            Front matter or ungrouped pages:
          </span>{" "}
          {formatPageNumbers(draft.unassignedPages)}
        </div>
      )}
    </section>
  );
}
