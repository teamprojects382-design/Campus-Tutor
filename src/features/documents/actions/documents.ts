"use server";

import { revalidatePath } from "next/cache";

import { abortUpload, createDownloadUrl, createUploadIntent, deleteDocument, finalizeUpload, renameDocument } from "@/features/documents/services/documents";
import { documentIdSchema, renameDocumentSchema } from "@/features/documents/schemas/document";
import { getDb, requireUser } from "@/features/documents/server/deps";
import type { Document } from "@/features/documents/types";
import { toSafeErrorResponse } from "@/lib/errors";

export type DocumentActionResult =
  | { ok: true; documentId: string; path: string; token: string }
  | { ok: false; message: string; code: string };

export async function createDocumentUploadAction(input: unknown): Promise<DocumentActionResult> {
  try {
    const user = await requireUser();
    const db = await getDb();
    const result = await createUploadIntent(db, user.id, input);
    if (!result.ok) return { ok: false, message: result.error.safeMessage, code: result.error.code };
    revalidatePath(`/study-spaces/${input && typeof input === "object" && "studySpaceId" in input ? String(input.studySpaceId) : ""}`);
    return { ok: true, documentId: result.value.documentId, path: result.value.path, token: result.value.token };
  } catch (error) {
    return { ok: false, ...toSafeErrorResponse(error) };
  }
}

export async function retryDocumentProcessingAction(documentId: string): Promise<{ ok: boolean; message?: string; code?: string }> {
  try {
    await requireUser();
    const id = documentIdSchema.parse(documentId);
    const db = await getDb();
    const result = await db.rpc("retry_document_processing", { p_document_id: id });
    if (result.error) return { ok: false, message: "Processing could not be retried.", code: "PROCESSING_RETRY_FAILED" };
    revalidatePath("/study-spaces");
    return { ok: true };
  } catch (error) {
    return { ok: false, ...toSafeErrorResponse(error) };
  }
}

export async function finalizeDocumentUploadAction(documentId: string): Promise<
  | { ok: true; document: Document }
  | { ok: false; message: string; code: string }
> {
  try {
    const user = await requireUser();
    const id = documentIdSchema.parse(documentId);
    const result = await finalizeUpload(await getDb(), user.id, id);
    if (!result.ok) return { ok: false, message: result.error.safeMessage, code: result.error.code };
    revalidatePath(`/study-spaces/${result.value.studySpaceId}/materials`);
    revalidatePath(`/study-spaces/${result.value.studySpaceId}`);
    return { ok: true, document: result.value };
  } catch (error) {
    return { ok: false, ...toSafeErrorResponse(error) };
  }
}

export async function abortDocumentUploadAction(documentId: string): Promise<{ ok: boolean; message?: string; code?: string }> {
  try {
    const user = await requireUser();
    const id = documentIdSchema.parse(documentId);
    const current = await abortUpload(await getDb(), user.id, id);
    if (!current.ok) return { ok: false, message: current.error.safeMessage, code: current.error.code };
    return { ok: true };
  } catch (error) {
    return { ok: false, ...toSafeErrorResponse(error) };
  }
}

export async function renameDocumentAction(input: unknown): Promise<{ ok: boolean; message?: string; code?: string }> {
  try {
    const user = await requireUser();
    const parsed = renameDocumentSchema.safeParse(input);
    if (!parsed.success) return { ok: false, message: "Please enter a valid material name.", code: "VALIDATION_ERROR" };
    const result = await renameDocument(await getDb(), user.id, parsed.data);
    if (!result.ok) return { ok: false, message: result.error.safeMessage, code: result.error.code };
    revalidatePath(`/study-spaces/${result.value.studySpaceId}/materials`);
    revalidatePath(`/study-spaces/${result.value.studySpaceId}`);
    return { ok: true };
  } catch (error) {
    return { ok: false, ...toSafeErrorResponse(error) };
  }
}

export async function deleteDocumentAction(documentId: string): Promise<{ ok: boolean; message?: string; code?: string }> {
  try {
    const user = await requireUser();
    const id = documentIdSchema.parse(documentId);
    const result = await deleteDocument(await getDb(), user.id, id);
    if (!result.ok) return { ok: false, message: result.error.safeMessage, code: result.error.code };
    revalidatePath(`/study-spaces/${result.value.studySpaceId}/materials`);
    revalidatePath(`/study-spaces/${result.value.studySpaceId}`);
    return { ok: true };
  } catch (error) {
    return { ok: false, ...toSafeErrorResponse(error) };
  }
}

export async function createDocumentDownloadUrlAction(documentId: string): Promise<{ ok: boolean; url?: string; message?: string }> {
  try {
    const user = await requireUser();
    const id = documentIdSchema.parse(documentId);
    const result = await createDownloadUrl(await getDb(), user.id, id);
    if (!result.ok) return { ok: false, message: result.error.safeMessage };
    return { ok: true, url: result.value };
  } catch (error) {
    return { ok: false, ...toSafeErrorResponse(error) };
  }
}
