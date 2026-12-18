"use client";

import { useEffect, useRef, useState } from "react";

import { createDocumentDownloadUrlAction, createDocumentUploadAction, finalizeDocumentUploadAction, abortDocumentUploadAction, deleteDocumentAction, renameDocumentAction, retryDocumentProcessingAction } from "@/features/documents/actions/documents";
import { useDocumentProcessing } from "@/features/document-processing/components/useDocumentProcessing";
import { isPdfMagicBytes } from "@/features/documents/schemas/document";
import type { Document } from "@/features/documents/types";
import { createClient } from "@/lib/supabase/client";

async function sha256(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function statusText(document: Document): string {
  if (document.processingStatus === "uploading") return "Uploading";
  if (document.processingStatus === "pending") return "Waiting to start";
  if (document.processingStatus === "processing") return "Processing — preparing study material";
  if (document.processingStatus === "ready") return `Ready · ${document.pageCount ?? 0} pages · ${document.chunkCount ?? 0} sections`;
  return `Couldn't process — ${document.processingError ?? "This PDF could not be processed."}`;
}

export function MaterialsManager({
  studySpaceId,
  initialDocuments,
  maxUploadMb,
}: {
  studySpaceId: string;
  initialDocuments: Document[];
  maxUploadMb: number;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [documents, setDocuments] = useState(initialDocuments);
  const [phase, setPhase] = useState<"idle" | "validating" | "requesting" | "uploading" | "finalizing" | "done" | "error">("idle");
  const [message, setMessage] = useState("");
  const [dragging, setDragging] = useState(false);
  const processingPump = useDocumentProcessing(documents);

  useEffect(() => {
    // Server refreshes are authoritative for processing status updates.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDocuments(initialDocuments);
  }, [initialDocuments]);

  async function uploadFile(file: File) {
    setMessage("");
    setPhase("validating");

    if (file.type !== "application/pdf" || !file.name.toLowerCase().endsWith(".pdf")) {
      setPhase("error");
      setMessage("Choose a PDF file.");
      return;
    }
    if (file.size <= 0 || file.size > maxUploadMb * 1024 * 1024) {
      setPhase("error");
      setMessage(`The PDF must be between 1 byte and ${maxUploadMb} MB.`);
      return;
    }

    const header = new Uint8Array(await file.slice(0, 5).arrayBuffer());
    if (!isPdfMagicBytes(header)) {
      setPhase("error");
      setMessage("This file does not appear to be a valid PDF.");
      return;
    }

    setPhase("requesting");
    const contentHash = await sha256(file);
    const intent = await createDocumentUploadAction({
      studySpaceId,
      filename: file.name,
      declaredSize: file.size,
      mimeType: "application/pdf",
      contentHash,
    });
    if (!intent.ok) {
      setPhase("error");
      setMessage(intent.message);
      return;
    }

    setPhase("uploading");
    const db = createClient();
    const { error: uploadError } = await db.storage
      .from("documents")
      .uploadToSignedUrl(intent.path, intent.token, file, { contentType: "application/pdf", upsert: false });
    if (uploadError) {
      await abortDocumentUploadAction(intent.documentId);
      setPhase("error");
      setMessage("The PDF could not be uploaded. Please try again.");
      return;
    }

    setPhase("finalizing");
    const finalized = await finalizeDocumentUploadAction(intent.documentId);
    if (!finalized.ok) {
      await abortDocumentUploadAction(intent.documentId);
      setPhase("error");
      setMessage(finalized.message ?? "The uploaded PDF could not be verified.");
      return;
    }

    setDocuments((current) => [
      finalized.document,
      ...current.filter((document) => document.id !== finalized.document.id),
    ]);
    setPhase("done");
    setMessage("PDF uploaded — waiting to be processed.");
  }

  async function rename(documentId: string, formData: FormData) {
    const name = String(formData.get("name") ?? "");
    const result = await renameDocumentAction({ id: documentId, name });
    if (!result.ok) {
      setPhase("error");
      setMessage(result.message ?? "The material could not be renamed.");
      return;
    }
    setDocuments((current) => current.map((document) => document.id === documentId ? { ...document, name: name.trim() } : document));
  }

  async function remove(documentId: string) {
    const result = await deleteDocumentAction(documentId);
    if (!result.ok) {
      setPhase("error");
      setMessage(result.message ?? "The material could not be deleted.");
      return;
    }
    setDocuments((current) => current.filter((document) => document.id !== documentId));
  }

  async function download(documentId: string) {
    const result = await createDocumentDownloadUrlAction(documentId);
    if (result.ok && result.url) window.open(result.url, "_blank", "noopener,noreferrer");
    else {
      setPhase("error");
      setMessage(result.message ?? "The download could not be prepared.");
    }
  }

  async function retry(documentId: string) {
    const result = await retryDocumentProcessingAction(documentId);
    if (result.ok) {
      setDocuments((current) => current.map((document) => document.id === documentId ? { ...document, processingStatus: "pending", processingError: null } : document));
    } else {
      setPhase("error");
      setMessage(result.message ?? "Processing could not be retried.");
    }
  }

  const pending = phase === "validating" || phase === "requesting" || phase === "uploading" || phase === "finalizing";

  return (
    <div className="space-y-6">
      <section aria-labelledby="upload-heading" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <h2 id="upload-heading" className="text-lg font-semibold">Add a PDF</h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">PDF only · maximum {maxUploadMb} MB</p>
        <div
          className={`mt-4 rounded-xl border border-dashed p-5 ${dragging ? "border-sky-500 bg-sky-50 dark:bg-sky-950/30" : "border-slate-300 dark:border-slate-700"}`}
          onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            const file = event.dataTransfer.files[0];
            if (file) void uploadFile(file);
          }}
        >
          <input
            ref={inputRef}
            type="file"
            accept="application/pdf,.pdf"
            disabled={pending}
            className="block w-full text-sm file:mr-4 file:rounded-md file:border-0 file:bg-sky-700 file:px-4 file:py-2 file:text-sm file:font-semibold file:text-white"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void uploadFile(file);
              event.currentTarget.value = "";
            }}
          />
        </div>
        {pending ? <progress className="mt-4 w-full" aria-label="Uploading PDF" /> : null}
        <div aria-live="polite" className="mt-3 text-sm text-slate-700 dark:text-slate-200">{pending ? "Uploading PDF…" : message}</div>
        {phase === "error" ? <p role="alert" className="mt-2 text-sm font-medium text-red-700">{message}</p> : null}
      </section>

      <section aria-labelledby="materials-list-heading" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <h2 id="materials-list-heading" className="text-lg font-semibold">Documents</h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          {documents.filter((document) => document.processingStatus === "ready").length} ready · {documents.filter((document) => document.processingStatus === "pending" || document.processingStatus === "processing").length} processing
        </p>
        {documents.some((document) => document.processingStatus === "pending" || document.processingStatus === "processing") ? <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Closing this tab pauses processing; reopening resumes it.</p> : null}
        {processingPump.paused ? <button type="button" onClick={processingPump.retry} className="mt-2 rounded-md border px-3 py-2 text-sm font-medium">Processing paused — Retry</button> : null}
        {documents.length === 0 ? (
          <p className="mt-4 text-sm text-slate-600 dark:text-slate-300">No materials uploaded yet.</p>
        ) : (
          <ul className="mt-4 divide-y divide-slate-200 dark:divide-slate-800">
            {documents.map((document) => (
              <li key={document.id} className="py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-medium">{document.name}</p>
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                      {document.fileSize ? `${Math.ceil(document.fileSize / 1024)} KB · ` : ""}
                      {new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(document.createdAt))}
                    </p>
                    <p className="mt-1 text-sm font-medium" aria-live="polite" aria-label={`Status: ${statusText(document)}`}>{statusText(document)}</p>
                    {document.processingStatus === "processing" ? <progress className="mt-2 w-full" aria-label="Processing PDF" /> : null}
                    {document.processingStatus === "failed" ? <button type="button" onClick={() => void retry(document.id)} className="mt-2 rounded-md border px-3 py-2 text-sm font-medium">Retry</button> : null}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <details>
                      <summary className="cursor-pointer rounded-md border px-3 py-2 text-sm font-medium">Rename</summary>
                      <form action={(formData) => void rename(document.id, formData)} className="mt-2 flex gap-2">
                        <label className="sr-only" htmlFor={`name-${document.id}`}>Material name</label>
                        <input id={`name-${document.id}`} name="name" defaultValue={document.name} maxLength={100} className="rounded-md border px-3 py-2 text-sm" />
                        <button type="submit" className="rounded-md bg-sky-700 px-3 py-2 text-sm font-medium text-white">Save</button>
                      </form>
                    </details>
                    <button type="button" onClick={() => void download(document.id)} className="rounded-md border px-3 py-2 text-sm font-medium">Download</button>
                    <details>
                      <summary className="cursor-pointer rounded-md border border-red-300 px-3 py-2 text-sm font-medium text-red-700">Delete</summary>
                      <button type="button" onClick={() => void remove(document.id)} className="mt-2 rounded-md bg-red-700 px-3 py-2 text-sm font-medium text-white">Confirm delete</button>
                    </details>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
