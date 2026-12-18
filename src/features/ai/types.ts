import { AppError } from "@/lib/errors";
import type { Result } from "@/lib/result";

export type EmbeddingBatch = {
  vectors: number[][];
  model: string;
  usage?: {
    prompt_tokens: number;
    total_tokens: number;
  };
};

export type EmbeddingProviderOptions = {
  abortSignal?: AbortSignal;
  remainingBudgetMs?: number;
};

export class EmbeddingProviderError extends AppError {
  readonly processingCode:
    | "EMBEDDING_FAILED"
    | "EMBEDDING_RATE_LIMITED"
    | "EMBEDDING_DIMENSION_MISMATCH";
  readonly retryAfterMs: number;

  constructor(
    code: "EMBEDDING_FAILED" | "EMBEDDING_RATE_LIMITED" | "EMBEDDING_DIMENSION_MISMATCH",
    safeMessage: string,
    retryAfterMs = 0,
  ) {
    super("EXTERNAL_SERVICE_ERROR", 502, safeMessage, safeMessage);
    this.processingCode = code;
    this.retryAfterMs = retryAfterMs;
  }
}

export interface AIProvider {
  embed(texts: string[], opts?: EmbeddingProviderOptions): Promise<Result<EmbeddingBatch, AppError>>;
  info: { provider: "openai" | "fake"; model: string; dimensions: 768 };
}

// Text and structured generation methods will be added in Phase 6; they are intentionally not part of this interface.
