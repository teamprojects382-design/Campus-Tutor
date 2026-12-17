import type { SupabaseClient } from "@supabase/supabase-js";

import { MAX_CONCURRENT_UPLOADING_PER_USER, STALE_UPLOADING_THRESHOLD_MS } from "@/features/documents/constants";
import { buildStoragePath, documentIdSchema, documentRowSchema, renameDocumentSchema, uploadIntentSchema } from "@/features/documents/schemas/document";
import type { Document } from "@/features/documents/types";
import { AppError, ExternalServiceError, NotFoundError, RateLimitError, ValidationError } from "@/lib/errors";
import { err, ok, type Result } from "@/lib/result";
import { serverEnv } from "@/lib/env";

function toDocument(row: unknown): Document {
  const parsed = documentRowSchema.parse(row);
  return {
    id: parsed.id,
    studySpaceId: parsed.study_space_id,
    userId: parsed.user_id,
    name: parsed.name,
    originalFilename: parsed.original_filename,
    mimeType: parsed.mime_type,
    fileSize: parsed.file_size,
    storagePath: parsed.storage_path,
    sourceType: parsed.source_type,
    sourceUrl: parsed.source_url,
    processingStatus: parsed.processing_status,
    processingError: parsed.processing_error,
    processingErrorCode: parsed.processing_error_code ?? null,
    pageCount: parsed.page_count ?? null,
    chunkCount: parsed.chunk_count ?? null,
    contentHash: parsed.content_hash,
    createdAt: parsed.created_at,
    updatedAt: parsed.updated_at,
  };
}

export async function listDocuments(db: SupabaseClient, userId: string, studySpaceId: string): Promise<Result<Document[], AppError>> {
  const owner = documentIdSchema.safeParse(userId);
  const space = documentIdSchema.safeParse(studySpaceId);
  if (!owner.success || !space.success) return err(new NotFoundError());

  const { data, error } = await db
    .from("documents")
    .select("*")
    .eq("user_id", owner.data)
    .eq("study_space_id", space.data)
    .order("created_at", { ascending: false });
  if (error) return err(new ExternalServiceError("Unable to list documents.", "We could not load this study space's materials right now."));
  try {
    return ok((data ?? []).map(toDocument));
  } catch {
    return err(new ExternalServiceError("Invalid document row.", "We could not load this study space's materials right now."));
  }
}

export async function getDocument(db: SupabaseClient, userId: string, documentId: string): Promise<Result<Document, AppError>> {
  const owner = documentIdSchema.safeParse(userId);
  const id = documentIdSchema.safeParse(documentId);
  if (!owner.success || !id.success) return err(new NotFoundError());

  const { data, error } = await db.from("documents").select("*").eq("id", id.data).eq("user_id", owner.data).maybeSingle();
  if (error) return err(new ExternalServiceError("Unable to load document.", "We could not load this document right now."));
  if (!data) return err(new NotFoundError());
  try {
    return ok(toDocument(data));
  } catch {
    return err(new ExternalServiceError("Invalid document row.", "We could not load this document right now."));
  }
}

export async function createUploadIntent(
  db: SupabaseClient,
  userId: string,
  input: unknown,
): Promise<Result<{ documentId: string; path: string; token: string; document: Document }, AppError>> {
  const parsed = uploadIntentSchema.safeParse(input);
  const owner = documentIdSchema.safeParse(userId);
  if (!parsed.success || !owner.success) {
    return err(new ValidationError("Invalid upload details.", "Please review the PDF and upload limits, then try again."));
  }

  const { studySpaceId, filename, declaredSize, mimeType, contentHash } = parsed.data;

  try {
    const { data: space, error: spaceError } = await db
      .from("study_spaces")
      .select("id")
      .eq("id", studySpaceId)
      .eq("user_id", owner.data)
      .maybeSingle();
    if (spaceError) throw spaceError;
    if (!space) return err(new NotFoundError());

    const { count: documentCount, error: documentCountError } = await db
      .from("documents")
      .select("id", { count: "exact", head: true })
      .eq("study_space_id", studySpaceId);
    if (documentCountError) throw documentCountError;
    if ((documentCount ?? 0) >= serverEnv.MAX_DOCUMENTS_PER_STUDY_SPACE) {
      return err(new RateLimitError("Document limit reached.", "You have reached the maximum number of materials in this study space."));
    }

    const { data: storageRows, error: storageError } = await db
      .from("documents")
      .select("file_size")
      .eq("user_id", owner.data)
      .in("processing_status", ["uploading", "pending", "processing", "ready"]);
    if (storageError) throw storageError;
    const usedBytes = (storageRows ?? []).reduce((sum, row) => sum + (row.file_size ?? 0), 0);
    if (usedBytes + declaredSize > serverEnv.MAX_STORAGE_PER_USER_MB * 1024 * 1024) {
      return err(new RateLimitError("Storage limit reached.", "You have reached the storage limit for your account."));
    }

    const { count: uploadingCount, error: uploadingError } = await db
      .from("documents")
      .select("id", { count: "exact", head: true })
      .eq("user_id", owner.data)
      .eq("processing_status", "uploading");
    if (uploadingError) throw uploadingError;
    if ((uploadingCount ?? 0) >= MAX_CONCURRENT_UPLOADING_PER_USER) {
      return err(new RateLimitError("Upload in progress.", "Finish or cancel your current uploads before starting another."));
    }

    if (contentHash) {
      const { data: duplicate, error: duplicateError } = await db
        .from("documents")
        .select("id")
        .eq("study_space_id", studySpaceId)
        .eq("content_hash", contentHash)
        .maybeSingle();
      if (duplicateError) throw duplicateError;
      if (duplicate) {
        return err(new ValidationError("Duplicate document.", "This PDF has already been uploaded to this study space."));
      }
    }

    const staleBefore = new Date(Date.now() - STALE_UPLOADING_THRESHOLD_MS).toISOString();
    const { data: staleRows, error: staleError } = await db
      .from("documents")
      .select("id,storage_path")
      .eq("user_id", owner.data)
      .eq("processing_status", "uploading")
      .lt("created_at", staleBefore);
    if (staleError) throw staleError;
    if (staleRows && staleRows.length > 0) {
      const paths = staleRows.map((row) => row.storage_path).filter((path): path is string => Boolean(path));
      if (paths.length > 0) {
        const { error: removeError } = await db.storage.from("documents").remove(paths);
        if (removeError) throw removeError;
      }
      const staleIds = staleRows.map((row) => row.id);
      const { error: staleDeleteError } = await db.from("documents").delete().in("id", staleIds);
      if (staleDeleteError) throw staleDeleteError;
    }

    const documentId = crypto.randomUUID();
    const path = buildStoragePath(owner.data, studySpaceId, documentId);
    const { data: inserted, error: insertError } = await db
      .from("documents")
      .insert({
        id: documentId,
        study_space_id: studySpaceId,
        user_id: owner.data,
        name: filename,
        original_filename: filename,
        mime_type: mimeType,
        file_size: declaredSize,
        storage_path: path,
        source_type: "upload",
        content_hash: contentHash ?? null,
      })
      .select("*")
      .single();
    if (insertError) throw insertError;

    const { data: signed, error: signedError } = await db.storage
      .from("documents")
      .createSignedUploadUrl(path, { upsert: false });
    if (signedError || !signed) {
      await db.from("documents").delete().eq("id", documentId);
      throw signedError ?? new Error("Unable to create signed upload URL.");
    }

    return ok({ documentId, path, token: signed.token, document: toDocument(inserted) });
  } catch (_error) {
    return err(new ExternalServiceError("Unable to start upload.", "We could not start this upload. Please try again."));
  }
}

export async function finalizeUpload(db: SupabaseClient, userId: string, documentId: string): Promise<Result<Document, AppError>> {
  const owner = documentIdSchema.safeParse(userId);
  const id = documentIdSchema.safeParse(documentId);
  if (!owner.success || !id.success) return err(new NotFoundError());

  const { data, error } = await db.rpc("finalize_document_upload", { p_document_id: id.data }).maybeSingle();
  if (error) {
    const current = await getDocument(db, owner.data, id.data);
    if (current.ok && current.value.storagePath) {
      await db.storage.from("documents").remove([current.value.storagePath]);
      await db.from("documents").delete().eq("id", id.data);
    }
    return err(new ValidationError("Unable to finalize upload.", "We could not verify the uploaded PDF. Please upload it again."));
  }
  if (!data) return err(new NotFoundError());
  try {
    return ok(toDocument(data));
  } catch {
    return err(new ExternalServiceError("Invalid document row.", "We could not finalize this upload."));
  }
}

export async function abortUpload(db: SupabaseClient, userId: string, documentId: string): Promise<Result<boolean, AppError>> {
  const owner = documentIdSchema.safeParse(userId);
  const id = documentIdSchema.safeParse(documentId);
  if (!owner.success || !id.success) return err(new NotFoundError());

  const current = await getDocument(db, owner.data, id.data);
  if (!current.ok) return err(current.error);
  if (current.value.processingStatus !== "uploading") {
    return err(new ValidationError("Upload cannot be aborted.", "This material is no longer in the upload stage."));
  }
  if (current.value.storagePath) {
    const { error } = await db.storage.from("documents").remove([current.value.storagePath]);
    if (error) return err(new ExternalServiceError("Unable to remove upload.", "We could not remove the unfinished upload. Please try again."));
  }
  const { error } = await db.from("documents").delete().eq("id", id.data);
  if (error) return err(new ExternalServiceError("Unable to remove upload row.", "We could not remove the unfinished upload. Please try again."));
  return ok(true);
}

export async function renameDocument(db: SupabaseClient, userId: string, input: unknown): Promise<Result<Document, AppError>> {
  const owner = documentIdSchema.safeParse(userId);
  const parsed = renameDocumentSchema.safeParse(input);
  if (!owner.success || !parsed.success) return err(new ValidationError("Invalid document name.", "Please enter a valid material name."));

  const { data, error } = await db
    .from("documents")
    .update({ name: parsed.data.name })
    .eq("id", parsed.data.id)
    .eq("user_id", owner.data)
    .select("*")
    .maybeSingle();
  if (error) return err(new ExternalServiceError("Unable to rename document.", "We could not rename this material right now."));
  if (!data) return err(new NotFoundError());
  try {
    return ok(toDocument(data));
  } catch {
    return err(new ExternalServiceError("Invalid document row.", "We could not rename this material right now."));
  }
}

export async function deleteDocument(db: SupabaseClient, userId: string, documentId: string): Promise<Result<{ studySpaceId: string }, AppError>> {
  const owner = documentIdSchema.safeParse(userId);
  const id = documentIdSchema.safeParse(documentId);
  if (!owner.success || !id.success) return err(new NotFoundError());

  const current = await getDocument(db, owner.data, id.data);
  if (!current.ok) return err(current.error);
  if (!current.value.storagePath) return err(new ExternalServiceError("Missing storage path.", "We could not delete this material right now."));

  const { error: removeError } = await db.storage.from("documents").remove([current.value.storagePath]);
  if (removeError) return err(new ExternalServiceError("Unable to remove document.", "The stored file could not be removed. Please try again."));

  const { error } = await db.from("documents").delete().eq("id", id.data).eq("user_id", owner.data);
  if (error) return err(new ExternalServiceError("Unable to delete document row.", "We could not delete this material right now."));
  return ok({ studySpaceId: current.value.studySpaceId });
}

export async function createDownloadUrl(db: SupabaseClient, userId: string, documentId: string): Promise<Result<string, AppError>> {
  const owner = documentIdSchema.safeParse(userId);
  const id = documentIdSchema.safeParse(documentId);
  if (!owner.success || !id.success) return err(new NotFoundError());

  const current = await getDocument(db, owner.data, id.data);
  if (!current.ok) return err(current.error);
  if (!current.value.storagePath) return err(new NotFoundError());

  const { data, error } = await db.storage
    .from("documents")
    .createSignedUrl(current.value.storagePath, 60, { download: true });
  if (error || !data) return err(new ExternalServiceError("Unable to create download.", "We could not prepare this download. Please try again."));
  return ok(data.signedUrl);
}
