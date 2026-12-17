import { err, ok, type Result } from "@/lib/result";
import type { AppError } from "@/lib/errors";
import type { EmbeddingBatch, AIProvider } from "@/features/ai/types";
import { EmbeddingProviderError } from "@/features/ai/types";

function hashText(text: string): number[] {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const seed = hash >>> 0;
  const vector = Array.from({ length: 768 }, (_, dimension) => {
    const value = Math.sin(seed * 0.0001 + dimension * 12.9898) * 43758.5453;
    return value - Math.floor(value);
  });
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  return vector.map((value) => value / norm);
}

export type FakeEmbeddingOptions = {
  failWith?: "EMBEDDING_FAILED" | "EMBEDDING_RATE_LIMITED" | "EMBEDDING_DIMENSION_MISMATCH";
  failAfterCalls?: number;
};

export function createFakeEmbeddingProvider(options: FakeEmbeddingOptions = {}): AIProvider & { callCount: () => number } {
  let calls = 0;
  return {
    info: { provider: "fake", model: "fake-embedding-768", dimensions: 768 },
    callCount: () => calls,
    async embed(texts): Promise<Result<EmbeddingBatch, AppError>> {
      calls += 1;
      if (options.failWith && calls > (options.failAfterCalls ?? 0)) {
        return err(new EmbeddingProviderError(options.failWith, "Fake embedding failure."));
      }
      return ok({ vectors: texts.map(hashText), model: "fake-embedding-768" });
    },
  };
}
