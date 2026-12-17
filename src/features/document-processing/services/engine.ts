import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import { NotFoundError } from "@/lib/errors";
import type { AIProvider } from "@/features/ai/types";
import { EmbeddingProviderError } from "@/features/ai/types";
import { CHUNKER_VERSION, EMBEDDING_DIMENSIONS } from "@/features/document-processing/constants";
import { createDeadline } from "@/features/document-processing/deadline";
import { processingError, ProcessingError } from "@/features/document-processing/errors";
import { extractPdfPages } from "@/features/document-processing/services/extract";
import { cleanPdfPages } from "@/features/document-processing/services/clean";
import { chunkCleanedPages } from "@/features/document-processing/services/chunk";
import { processingDocumentSchema, type ProcessingSliceResult } from "@/features/document-processing/types";

const jobSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(["queued", "running", "succeeded", "failed"]),
  stage: z.enum(["extract", "embed"]).nullable(),
  attempts: z.number().int().nonnegative(),
  lock_token: z.string().uuid().nullable(),
  locked_until: z.string().nullable(),
  progress: z.record(z.string(), z.unknown()).default({}),
  error_code: z.string().nullable(),
});

type EngineConfig = {
  maxPages: number;
  maxExtractedChars: number;
  maxChunks: number;
  dailyChunkLimit: number;
  sliceBudgetSeconds: number;
  leaseSeconds: number;
  embeddingBatchSize: number;
};

export function createProcessingEngine(input: {
  adminDb: SupabaseClient<Database>;
  embedder: AIProvider | null;
  clock?: () => number;
  config: EngineConfig;
}) {
  const clock = input.clock ?? Date.now;

  async function runSlice(params: {
    userDb: SupabaseClient<Database>;
    userId: string;
    documentId: string;
  }): Promise<ProcessingSliceResult> {
    const documentResult = await params.userDb
      .from("documents")
      .select("id,study_space_id,user_id,storage_path,processing_status,page_count,chunk_count,processing_error_code,processing_error")
      .eq("id", params.documentId)
      .eq("user_id", params.userId)
      .maybeSingle();

    if (documentResult.error || !documentResult.data) throw new NotFoundError();
    const parsedDocument = processingDocumentSchema.safeParse(documentResult.data);
    if (!parsedDocument.success) throw new NotFoundError();
    const document = parsedDocument.data;

    if (document.processing_status === "ready") {
      return { documentStatus: "ready", jobStatus: "succeeded", stage: null, progress: { chunksTotal: document.chunk_count ?? 0, chunksEmbedded: document.chunk_count ?? 0 }, done: true, busy: false };
    }
    if (document.processing_status === "failed") {
      return { documentStatus: "failed", jobStatus: "failed", stage: null, progress: { chunksTotal: document.chunk_count ?? 0, chunksEmbedded: 0 }, done: true, busy: false, error: document.processing_error_code ? { code: document.processing_error_code, message: document.processing_error ?? "This PDF could not be processed." } : undefined };
    }
    if (!input.embedder) {
      return { documentStatus: document.processing_status, jobStatus: "queued", stage: null, progress: { chunksTotal: document.chunk_count ?? 0, chunksEmbedded: 0 }, done: false, busy: false, error: { code: "PROCESSING_UNAVAILABLE", message: processingError("PROCESSING_UNAVAILABLE").safeMessage } };
    }

    const claimed = await input.adminDb.rpc("claim_processing_job", {
      p_document_id: document.id,
      p_lease_seconds: input.config.leaseSeconds,
    });

    let job;
    if (!claimed.data) {
      const existing = await input.adminDb.from("processing_jobs").select("id,status,stage,attempts,locked_until,progress,error_code").eq("document_id", document.id).maybeSingle();
      const parsedJob = jobSchema.safeParse(existing.data);
      if (existing.error || !parsedJob.success) throw new NotFoundError();
      job = parsedJob.data;
      const retryAfterMs = job.locked_until ? Math.max(0, Date.parse(job.locked_until) - clock()) : 1000;
      return { documentStatus: document.processing_status, jobStatus: job.status, stage: job.stage, progress: { chunksTotal: document.chunk_count ?? 0, chunksEmbedded: 0 }, done: false, busy: true, retryAfterMs };
    }

    const parsedJob = jobSchema.safeParse(claimed.data);
    if (!parsedJob.success || !parsedJob.data.lock_token) throw new NotFoundError();
    job = parsedJob.data;
    const lockToken = job.lock_token;
    if (!lockToken) throw new NotFoundError();

    const deadline = createDeadline(input.config.sliceBudgetSeconds * 1000, clock);

    try {
      if (job.stage === null || job.stage === "extract") {
        if (!document.storage_path) throw processingError("STORAGE_READ_FAILED");
        const download = await params.userDb.storage.from("documents").download(document.storage_path);
        if (download.error || !download.data) throw processingError("STORAGE_READ_FAILED");
        const extracted = await extractPdfPages(new Uint8Array(await download.data.arrayBuffer()), {
          maxPages: input.config.maxPages,
          maxChars: input.config.maxExtractedChars,
        });
        if (!extracted.ok) throw extracted.error;

        const cleaned = cleanPdfPages(extracted.value.pages);
        const chunked = chunkCleanedPages(cleaned, input.config.maxChunks);
        if (!chunked.ok) throw chunked.error;

        const since = new Date(clock() - 24 * 60 * 60 * 1000).toISOString();
        const usedResult = await input.adminDb.rpc("embedding_chunks_used_since", { p_user_id: document.user_id, p_since: since });
        if (usedResult.error) throw processingError("UNKNOWN");
        const used = typeof usedResult.data === "number" ? usedResult.data : 0;
        if (used + chunked.value.length > input.config.dailyChunkLimit) throw processingError("DAILY_LIMIT_REACHED");

        await input.adminDb.from("document_chunks").delete().eq("document_id", document.id);
        for (let index = 0; index < chunked.value.length; index += 100) {
          const batch = chunked.value.slice(index, index + 100);
          const insert = await input.adminDb.from("document_chunks").insert(batch.map((chunk) => ({
            document_id: document.id,
            study_space_id: document.study_space_id,
            user_id: document.user_id,
            chunk_index: chunk.chunkIndex,
            content: chunk.content,
            content_hash: chunk.contentHash,
            page_number: chunk.pageNumber,
            section: chunk.section,
            token_estimate: chunk.tokenEstimate,
            metadata: chunk.metadata,
            embedding: null,
            embedding_model: null,
          })));
          if (insert.error) throw processingError("UNKNOWN");
        }

        await input.adminDb.rpc("yield_processing_job", {
          p_job_id: job.id,
          p_lock_token: lockToken,
          p_stage: "embed",
          p_progress: { pagesTotal: extracted.value.pages.length, chunksTotal: chunked.value.length, chunksEmbedded: 0 },
        });

        return { documentStatus: "processing", jobStatus: "queued", stage: "embed", progress: { pagesTotal: extracted.value.pages.length, chunksTotal: chunked.value.length, chunksEmbedded: 0 }, done: false, busy: false };
      }

      let chunksTotal = 0;
      let chunksEmbedded = 0;
      while (!deadline.expired()) {
        const remaining = await input.adminDb.from("document_chunks").select("id,chunk_index,content").eq("document_id", document.id).is("embedding", null).order("chunk_index", { ascending: true }).limit(input.config.embeddingBatchSize);
        if (remaining.error) throw processingError("UNKNOWN");
        const countResult = await input.adminDb.from("document_chunks").select("id", { count: "exact", head: true }).eq("document_id", document.id);
        chunksTotal = countResult.count ?? chunksTotal;

        if (!remaining.data || remaining.data.length === 0) {
          const pagesTotal = typeof job.progress.pagesTotal === "number" ? job.progress.pagesTotal : (document.page_count ?? 0);
          await input.adminDb.rpc("complete_processing_job", {
            p_job_id: job.id,
            p_lock_token: lockToken,
            p_page_count: pagesTotal,
            p_chunk_count: chunksTotal,
            p_chunker_version: CHUNKER_VERSION,
            p_embedding_model: input.embedder.info.model,
          });
          return { documentStatus: "ready", jobStatus: "succeeded", stage: null, progress: { chunksTotal, chunksEmbedded: chunksTotal }, done: true, busy: false };
        }

        const providerResult = await input.embedder.embed(remaining.data.map((row) => row.content), { remainingBudgetMs: deadline.remaining() });
        if (!providerResult.ok) {
          const providerError = providerResult.error;
          if (providerError instanceof EmbeddingProviderError && providerError.processingCode === "EMBEDDING_DIMENSION_MISMATCH") {
            await input.adminDb.rpc("fail_processing_job", { p_job_id: job.id, p_lock_token: lockToken, p_code: "EMBEDDING_DIMENSION_MISMATCH", p_message: processingError("EMBEDDING_DIMENSION_MISMATCH").safeMessage, p_retryable: false, p_retry_delay_seconds: 0 });
          } else if (providerError instanceof EmbeddingProviderError && providerError.processingCode === "EMBEDDING_RATE_LIMITED") {
            const delay = providerError.retryAfterMs;
            if (delay <= deadline.remaining()) {
              await new Promise((resolve) => setTimeout(resolve, delay));
              continue;
            }
            await input.adminDb.rpc("fail_processing_job", { p_job_id: job.id, p_lock_token: lockToken, p_code: "EMBEDDING_RATE_LIMITED", p_message: processingError("EMBEDDING_RATE_LIMITED").safeMessage, p_retryable: true, p_retry_delay_seconds: Math.ceil(delay / 1000) });
          } else {
            await input.adminDb.rpc("fail_processing_job", { p_job_id: job.id, p_lock_token: lockToken, p_code: "EMBEDDING_FAILED", p_message: processingError("EMBEDDING_FAILED").safeMessage, p_retryable: true, p_retry_delay_seconds: 5 });
          }
          return { documentStatus: "failed", jobStatus: "failed", stage: "embed", progress: { chunksTotal, chunksEmbedded }, done: true, busy: false, error: { code: "EMBEDDING_FAILED", message: processingError("EMBEDDING_FAILED").safeMessage } };
        }

        if (providerResult.value.vectors.some((vector) => vector.length !== EMBEDDING_DIMENSIONS)) {
          throw processingError("EMBEDDING_DIMENSION_MISMATCH");
        }

        const items = remaining.data.map((row, index) => {
          const vector = providerResult.value.vectors[index];
          if (!vector) throw processingError("EMBEDDING_DIMENSION_MISMATCH");
          return {
            chunk_id: row.id,
            embedding: `[${vector.join(",")}]`,
            embedding_model: providerResult.value.model,
          };
        });
        const updated = await input.adminDb.rpc("set_chunk_embeddings", { p_job_id: job.id, p_lock_token: lockToken, p_items: items });
        if (updated.error) throw processingError("UNKNOWN");
        const updatedCount = typeof updated.data === "number" ? updated.data : 0;
        chunksEmbedded += updatedCount;

        await input.adminDb.from("usage_events").insert({
          user_id: document.user_id,
          event_name: "embedding_batch",
          metadata: { chunks: updatedCount, model: providerResult.value.model },
        });

        await input.adminDb.rpc("yield_processing_job", {
          p_job_id: job.id,
          p_lock_token: lockToken,
          p_stage: "embed",
          p_progress: { chunksTotal, chunksEmbedded },
        });

        if (!deadline.expired()) continue;
      }

      await input.adminDb.rpc("yield_processing_job", {
        p_job_id: job.id,
        p_lock_token: lockToken,
        p_stage: "embed",
        p_progress: { chunksTotal, chunksEmbedded },
      });
      return { documentStatus: "processing", jobStatus: "queued", stage: "embed", progress: { chunksTotal, chunksEmbedded }, done: false, busy: false };
    } catch (error) {
      if (error instanceof ProcessingError) {
        await input.adminDb.rpc("fail_processing_job", {
          p_job_id: job.id,
          p_lock_token: lockToken,
          p_code: error.code,
          p_message: error.safeMessage,
          p_retryable: error.retryable,
          p_retry_delay_seconds: 5,
        });
        return { documentStatus: "failed", jobStatus: "failed", stage: job.stage, progress: { chunksTotal: 0, chunksEmbedded: 0 }, done: true, busy: false, error: { code: error.code, message: error.safeMessage } };
      }
      throw error;
    }
  }

  return { runSlice };
}

export async function processDocumentForUser(params: {
  userDb: SupabaseClient<Database>;
  adminDb: SupabaseClient<Database>;
  embedder: AIProvider | null;
  config: EngineConfig;
  userId: string;
  documentId: string;
}) {
  return createProcessingEngine({ adminDb: params.adminDb, embedder: params.embedder, config: params.config }).runSlice({
    userDb: params.userDb,
    userId: params.userId,
    documentId: params.documentId,
  });
}
