"use client";

import { useState, type ChangeEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileText, Trash2, Upload } from "lucide-react";
import type { SourceDocumentSummary } from "@policydiff/contracts";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";

const MAX_PDF_BYTES = 2 * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      const payload = result.split(",")[1];
      if (!payload) {
        reject(new Error("Could not read PDF file."));
        return;
      }
      resolve(payload);
    };
    reader.onerror = () => reject(new Error("Could not read PDF file."));
    reader.readAsDataURL(file);
  });
}

export default function VaultPage() {
  const [busy, setBusy] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const files = useQuery({
    queryKey: ["files"],
    queryFn: () => api<{ files: SourceDocumentSummary[] }>("/files"),
  });

  async function handleUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;

    setError("");
    setMessage("");

    if (!file.name.toLowerCase().endsWith(".pdf")) {
      setError("Please choose a .pdf file.");
      event.target.value = "";
      return;
    }

    if (file.size === 0 || file.size > MAX_PDF_BYTES) {
      setError("Choose a non-empty PDF smaller than 2 MB.");
      event.target.value = "";
      return;
    }

    setBusy(true);
    try {
      const content = await readBase64(file);
      await api<{ file: SourceDocumentSummary; message: string }>("/files", {
        method: "POST",
        body: JSON.stringify({ name: file.name, content }),
      });
      setMessage("PDF uploaded and saved to your private vault.");
      await files.refetch();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setBusy(false);
      event.target.value = "";
    }
  }

  async function handleDelete(id: string) {
    setError("");
    setMessage("");
    setDeletingId(id);
    try {
      await api(`/files/${id}`, {
        method: "DELETE",
        body: "{}",
      });
      setMessage("PDF removed from your vault.");
      await files.refetch();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not remove PDF.");
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <>
      <span className="eyebrow">Personal policy vault</span>
      <h1>Your policies, in one place.</h1>

      <section className="card">
        <div className="flex items-center gap-2 mb-3">
          <Upload className="h-5 w-5 text-blue-700" aria-hidden="true" />
          <h2 className="mb-0">Store a policy PDF</h2>
        </div>
        <label htmlFor="pdf">Upload a PDF (up to 2 MB)</label>
        <input
          id="pdf"
          type="file"
          accept=".pdf,application/pdf"
          disabled={busy}
          onChange={(e) => void handleUpload(e)}
        />
        {busy && <p role="status">Uploading…</p>}
        {message && (
          <p role="status" className="text-blue-800 font-medium">
            {message}
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <p>
          Files are stored privately in your workspace. Automated extraction and
          policy comparison will arrive in future milestones.
        </p>
      </section>

      <section className="card mt-6">
        <h2>Your stored PDFs</h2>
        {files.isPending ? (
          <p role="status">Loading files…</p>
        ) : files.error ? (
          <div>
            <p role="alert">{files.error.message}</p>
            <Button onClick={() => void files.refetch()}>Retry</Button>
          </div>
        ) : files.data.files.length === 0 ? (
          <div className="empty">
            <FileText aria-hidden="true" />
            <p>No PDFs uploaded yet. Add your first policy document above.</p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-200 mt-4">
            {files.data.files.map((file) => (
              <li
                key={file.id}
                className="flex items-center justify-between gap-4 py-3"
              >
                <div className="min-w-0">
                  <p className="font-medium text-slate-900 truncate mb-0">
                    {file.name}
                  </p>
                  <p className="text-xs text-slate-500 mb-0">
                    {formatBytes(file.sizeBytes)} · Uploaded{" "}
                    {new Date(file.createdAt).toLocaleString()}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={deletingId === file.id || busy}
                  onClick={() => void handleDelete(file.id)}
                  aria-label={`Delete ${file.name}`}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  {deletingId === file.id ? "Removing…" : "Remove"}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
