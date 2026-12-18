import { z } from "zod";

import type { AppError } from "@/lib/errors";
import { err, ok, type Result } from "@/lib/result";
import type { EmbeddingBatch, AIProvider, EmbeddingProviderOptions } from "@/features/ai/types";
import { EmbeddingProviderError } from "@/features/ai/types";

const EMBEDDING_DIMENSIONS = 768;

const embeddingResponseSchema = z.object({
  object: z.literal("list"),
  model: z.string().min(1),
  data: z.array(z.object({
    index: z.number().int().nonnegative(),
    embedding: z.array(z.number().finite()),
  })).min(1),
  usage: z.object({
    prompt_tokens: z.number().int().nonnegative(),
    total_tokens: z.number().int().nonnegative(),
  }).optional(),
});

function parseRetryAfter(value: string | null, nowMs: number): number {
  if (!value) return 1000;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000);
  const dateMs = Date.parse(value);
  if (Number.isFinite(dateMs)) return Math.max(0, dateMs - nowMs);
  return 1000;
}

function jitteredDelay(attempt: number): number {
  const base = Math.min(8000, 500 * 2 ** attempt);
  return Math.round(base * (0.75 + Math.random() * 0.5));
}

export function createOpenAIEmbeddingProvider(apiKey: string, model = "text-embedding-3-small"): AIProvider {
  return {
    info: { provider: "openai", model, dimensions: EMBEDDING_DIMENSIONS },
    async embed(texts, opts: EmbeddingProviderOptions = {}): Promise<Result<EmbeddingBatch, AppError>> {
      if (texts.length === 0) {
        return err(new EmbeddingProviderError("EMBEDDING_FAILED", "Embedding input is empty."));
      }

      const budgetMs = opts.remainingBudgetMs ?? 40_000;
      const started = Date.now();

      for (let attempt = 0; attempt <= 3; attempt += 1) {
        if (opts.abortSignal?.aborted) {
          return err(new EmbeddingProviderError("EMBEDDING_FAILED", "Embedding request was cancelled."));
        }

        const elapsed = Date.now() - started;
        if (elapsed >= budgetMs) {
          return err(new EmbeddingProviderError("EMBEDDING_FAILED", "Embedding service timed out."));
        }

        const timeoutMs = Math.max(1, budgetMs - elapsed);
        const controller = new AbortController();
        const abortFromParent = () => controller.abort();
        opts.abortSignal?.addEventListener("abort", abortFromParent, { once: true });

        try {
          const response = await fetch("https://api.openai.com/v1/embeddings", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${apiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              input: texts,
              model,
              dimensions: EMBEDDING_DIMENSIONS,
              encoding_format: "float",
            }),
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(timeoutMs)]),
          });

          if (!response.ok) {
            if (response.status === 429) {
              const retryAfterMs = parseRetryAfter(response.headers.get("retry-after"), Date.now());
              if (attempt < 3) {
                const delay = retryAfterMs > 0 ? retryAfterMs : jitteredDelay(attempt);
                if (Date.now() - started + delay <= budgetMs) {
                  await new Promise((resolve) => setTimeout(resolve, delay));
                  continue;
                }
              }
              return err(new EmbeddingProviderError("EMBEDDING_RATE_LIMITED", "Embedding service is busy.", retryAfterMs));
            }

            if (response.status >= 500 && attempt < 3) {
              const delay = jitteredDelay(attempt);
              if (Date.now() - started + delay <= budgetMs) {
                await new Promise((resolve) => setTimeout(resolve, delay));
                continue;
              }
            }

            return err(new EmbeddingProviderError("EMBEDDING_FAILED", "Embedding service request failed."));
          }

          const json: unknown = await response.json();
          const parsed = embeddingResponseSchema.safeParse(json);
          if (!parsed.success) {
            return err(new EmbeddingProviderError("EMBEDDING_FAILED", "Embedding service returned an invalid response."));
          }

          const ordered = [...parsed.data.data].sort((a, b) => a.index - b.index);
          if (ordered.length !== texts.length || ordered.some((item, index) => item.index !== index)) {
            return err(new EmbeddingProviderError("EMBEDDING_FAILED", "Embedding service returned incomplete results."));
          }

          for (const item of ordered) {
            if (item.embedding.length !== EMBEDDING_DIMENSIONS) {
              return err(new EmbeddingProviderError("EMBEDDING_DIMENSION_MISMATCH", "Embedding dimension mismatch."));
            }
          }

          return ok({
            vectors: ordered.map((item) => item.embedding),
            model: parsed.data.model,
            usage: parsed.data.usage,
          });
        } catch (error) {
          if (opts.abortSignal?.aborted || (error instanceof Error && error.name === "TimeoutError")) {
            return err(new EmbeddingProviderError("EMBEDDING_FAILED", "Embedding service timed out."));
          }
          if (attempt < 3) {
            const delay = jitteredDelay(attempt);
            if (Date.now() - started + delay <= budgetMs) {
              await new Promise((resolve) => setTimeout(resolve, delay));
              continue;
            }
          }
          return err(new EmbeddingProviderError("EMBEDDING_FAILED", "Embedding service is unavailable."));
        } finally {
          opts.abortSignal?.removeEventListener("abort", abortFromParent);
        }
      }

      return err(new EmbeddingProviderError("EMBEDDING_FAILED", "Embedding service is unavailable."));
    },
  };
}
