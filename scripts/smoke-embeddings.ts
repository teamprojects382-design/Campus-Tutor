import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { execFileSync } from "node:child_process";

import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { createOpenAIEmbeddingProvider } from "@/features/ai/providers/openai";
import type { Database } from "@/lib/supabase/database.types";

process.loadEnvFile(".env.local");

const envSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  AI_API_KEY: z.string().min(1),
  EMBEDDING_MODEL: z.string().min(1),
});

function vectorText(vector: number[]): string {
  return `[${vector.join(",")}]`;
}

function parseVector(value: unknown): number[] {
  if (typeof value !== "string") throw new Error("Embedding readback was not a vector string.");
  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "number" || !Number.isFinite(item))) {
    throw new Error("Embedding readback was not a finite number array.");
  }
  return parsed;
}

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let index = 0; index < a.length; index += 1) {
    const aValue = a[index] ?? 0;
    const bValue = b[index] ?? 0;
    dot += aValue * bValue;
    normA += aValue * aValue;
    normB += bValue * bValue;
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function sqlCosine(a: number[], b: number[]): number {
  const sql = `select 1 - ('${vectorText(a)}'::public.vector <=> '${vectorText(b)}'::public.vector) as similarity;`;
  const sqlPath = path.join(os.tmpdir(), `campus-tutor-cosine-${process.pid}.sql`);
  fs.writeFileSync(sqlPath, sql);
  const command = process.platform === "win32" ? (process.env.ComSpec ?? "cmd.exe") : "pnpm";
  const args = process.platform === "win32"
    ? ["/d", "/c", `pnpm exec supabase db query --local --file ${sqlPath}`]
    : ["exec", "supabase", "db", "query", "--local", "--file", sqlPath];
  let output: string;
  try {
    output = execFileSync(command, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } finally {
    fs.unlinkSync(sqlPath);
  }
  const start = output.indexOf("{");
  const end = output.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("Supabase SQL query returned no JSON.");
  const parsed = JSON.parse(output.slice(start, end + 1)) as { rows?: Array<{ similarity?: number | string }> };
  const similarity = parsed.rows?.[0]?.similarity;
  const value = typeof similarity === "number" ? similarity : Number(similarity);
  if (!Number.isFinite(value)) throw new Error("SQL cosine similarity was invalid.");
  return value;
}

describe("real embeddings smoke", () => {
  it("calls OpenAI, round-trips a vector, and compares similarities", async () => {
    const env = envSchema.parse(process.env);
    const admin = createClient<Database>(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const provider = createOpenAIEmbeddingProvider(env.AI_API_KEY, env.EMBEDDING_MODEL);
    const result = await provider.embed([
      "The mitochondria produces energy for a cell.",
      "Cellular respiration generates usable energy.",
      "The moon orbits a distant planet.",
    ], { remainingBudgetMs: 40_000 });

    if (!result.ok) {
      throw new Error(`OpenAI smoke failed: ${result.error.code} — ${result.error.safeMessage}`);
    }
    expect(result.value.vectors).toHaveLength(3);
    expect(result.value.vectors.every((vector) => vector.length === 768)).toBe(true);
    expect(result.value.model).toBe(env.EMBEDDING_MODEL);

    const email = `smoke-${crypto.randomUUID()}@example.com`;
    const created = await admin.auth.admin.createUser({ email, password: "Password123!", email_confirm: true });
    if (!created.data.user) throw new Error("Unable to create smoke test user.");
    const userId = created.data.user.id;
    const spaceId = crypto.randomUUID();
    const documentId = crypto.randomUUID();
    const chunkId = crypto.randomUUID();
    const jobId = crypto.randomUUID();
    const lockToken = crypto.randomUUID();
    const storagePath = `${userId}/${spaceId}/${documentId}.pdf`;

    try {
      const space = await admin.from("study_spaces").insert({ id: spaceId, user_id: userId, name: "Embeddings smoke" });
      expect(space.error).toBeNull();
      const document = await admin.from("documents").insert({
        id: documentId, study_space_id: spaceId, user_id: userId, name: "smoke.pdf",
        original_filename: "smoke.pdf", mime_type: "application/pdf", file_size: 10,
        storage_path: storagePath, source_type: "upload", processing_status: "pending",
      });
      expect(document.error).toBeNull();
      const chunk = await admin.from("document_chunks").insert({
        id: chunkId, document_id: documentId, study_space_id: spaceId, user_id: userId,
        chunk_index: 0, content: "Synthetic smoke chunk", content_hash: crypto.createHash("sha256").update("smoke").digest("hex"),
      });
      expect(chunk.error).toBeNull();
      const job = await admin.from("processing_jobs").insert({
        id: jobId, user_id: userId, document_id: documentId, job_type: "process_document",
        status: "running", lock_token: lockToken, locked_until: new Date(Date.now() + 90_000).toISOString(),
      });
      expect(job.error).toBeNull();

      const vector = result.value.vectors[0];
      if (!vector) throw new Error("Missing real embedding vector.");
      const set = await admin.rpc("set_chunk_embeddings", {
        p_job_id: jobId,
        p_lock_token: lockToken,
        p_items: [{ chunk_id: chunkId, embedding: vectorText(vector), embedding_model: result.value.model }],
      });
      expect(set.error).toBeNull();
      expect(set.data).toBe(1);

      const readback = await admin.from("document_chunks").select("embedding").eq("id", chunkId).single();
      expect(readback.error).toBeNull();
      const parsedVector = parseVector(readback.data?.embedding);
      expect(parsedVector).toHaveLength(768);

      const vectorA = result.value.vectors[0];
      const vectorB = result.value.vectors[1];
      const vectorC = result.value.vectors[2];
      if (!vectorA || !vectorB || !vectorC) throw new Error("Missing real embedding vectors.");
      const localRelated = cosine(vectorA, vectorB);
      const localUnrelated = cosine(vectorA, vectorC);
      const sqlRelated = sqlCosine(vectorA, vectorB);
      const sqlUnrelated = sqlCosine(vectorA, vectorC);
      expect(localRelated).toBeGreaterThan(localUnrelated);
      expect(sqlRelated).toBeGreaterThan(sqlUnrelated);

      const usage = result.value.usage;
      process.stdout.write(`${JSON.stringify({
        provider: "openai",
        model: result.value.model,
        vectors: result.value.vectors.length,
        dimensions: 768,
        promptTokens: usage?.prompt_tokens ?? null,
        totalTokens: usage?.total_tokens ?? null,
        cost: "not returned by provider",
        localRelated,
        localUnrelated,
        sqlRelated,
        sqlUnrelated,
        roundTrip: "passed",
      })}\n`);
    } finally {
      await admin.storage.from("documents").remove([storagePath]);
      await admin.from("document_chunks").delete().eq("document_id", documentId);
      await admin.from("processing_jobs").delete().eq("document_id", documentId);
      await admin.from("documents").delete().eq("id", documentId);
      await admin.from("study_spaces").delete().eq("id", spaceId);
      await admin.auth.admin.deleteUser(userId);
    }
  }, 60_000);
});
