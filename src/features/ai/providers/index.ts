import { serverEnv } from "@/lib/env";
import type { AIProvider } from "@/features/ai/types";
import { createOpenAIEmbeddingProvider } from "@/features/ai/providers/openai";
import { createFakeEmbeddingProvider } from "@/features/ai/providers/fake";

export function getEmbeddingProvider(): AIProvider | null {
  if (serverEnv.AI_PROVIDER === "fake") {
    if (serverEnv.NODE_ENV === "production") return null;
    return createFakeEmbeddingProvider();
  }
  if (serverEnv.AI_PROVIDER !== "openai") return null;
  if (!serverEnv.AI_API_KEY) return null;
  return createOpenAIEmbeddingProvider(serverEnv.AI_API_KEY, serverEnv.EMBEDDING_MODEL);
}
