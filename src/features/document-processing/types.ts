import { z } from "zod";

export const processingDocumentSchema = z.object({
  id: z.string().uuid(),
  study_space_id: z.string().uuid(),
  user_id: z.string().uuid(),
  storage_path: z.string().min(1).nullable(),
  processing_status: z.enum(["uploading", "pending", "processing", "ready", "failed"]),
  page_count: z.number().int().nonnegative().nullable(),
  chunk_count: z.number().int().nonnegative().nullable(),
  processing_error_code: z.string().nullable(),
  processing_error: z.string().nullable(),
});

export type ProcessingDocument = z.infer<typeof processingDocumentSchema>;

export type ProcessingProgress = {
  pagesTotal?: number;
  chunksTotal: number;
  chunksEmbedded: number;
};

export type ProcessingSliceResult = {
  documentStatus: "uploading" | "pending" | "processing" | "ready" | "failed";
  jobStatus: "queued" | "running" | "succeeded" | "failed" | "none";
  stage: "extract" | "embed" | null;
  progress: ProcessingProgress;
  done: boolean;
  busy: boolean;
  retryAfterMs?: number;
  error?: { code: string; message: string };
};
