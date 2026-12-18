import { z } from "zod";

import { getDb, getUserOrNull } from "@/features/documents/server/deps";
import { getProcessingAdminDb } from "@/features/document-processing/server/admin";
import { getEmbeddingProvider } from "@/features/ai/providers";
import { processDocumentForUser } from "@/features/document-processing/services/engine";
import { NotFoundError } from "@/lib/errors";
import { serverEnv } from "@/lib/env";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: { code: "FORBIDDEN", message: "Cross-site requests are not allowed." } }, { status: 403 });
  }

  const origin = request.headers.get("origin");
  if (origin) {
    try {
      const originUrl = new URL(origin);
      const requestUrl = new URL(request.url);
      if (originUrl.host !== requestUrl.host) {
        return Response.json({ error: { code: "FORBIDDEN", message: "Cross-site requests are not allowed." } }, { status: 403 });
      }
    } catch {
      return Response.json({ error: { code: "FORBIDDEN", message: "Invalid origin." } }, { status: 403 });
    }
  }

  const user = await getUserOrNull();
  if (!user) {
    return Response.json({ error: { code: "AUTH_ERROR", message: "You need to sign in." } }, { status: 401 });
  }

  const { id } = await context.params;
  const parsedId = z.string().uuid().safeParse(id);
  if (!parsedId.success) {
    return Response.json({ error: { code: "VALIDATION_ERROR", message: "Invalid document." } }, { status: 400 });
  }

  try {
    const userDb = await getDb();
    const result = await processDocumentForUser({
      userDb,
      adminDb: getProcessingAdminDb(),
      embedder: getEmbeddingProvider(),
      userId: user.id,
      documentId: parsedId.data,
      config: {
        maxPages: serverEnv.MAX_PAGES_PER_DOCUMENT,
        maxExtractedChars: serverEnv.MAX_EXTRACTED_CHARS,
        maxChunks: serverEnv.MAX_CHUNKS_PER_DOCUMENT,
        dailyChunkLimit: serverEnv.MAX_EMBEDDED_CHUNKS_PER_USER_PER_DAY,
        sliceBudgetSeconds: serverEnv.PROCESSING_SLICE_BUDGET_SECONDS,
        leaseSeconds: serverEnv.PROCESSING_LEASE_SECONDS,
        embeddingBatchSize: serverEnv.EMBEDDING_BATCH_SIZE,
      },
    });
    return Response.json(result);
  } catch (error) {
    if (error instanceof NotFoundError) {
      return Response.json({ error: { code: "NOT_FOUND", message: "Document not found." } }, { status: 404 });
    }
    return Response.json({ error: { code: "INTERNAL_SERVER_ERROR", message: "Processing could not start." } }, { status: 500 });
  }
}
