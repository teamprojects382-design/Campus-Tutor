import crypto from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createFakeEmbeddingProvider } from "@/features/ai/providers/fake";
import { processDocumentForUser } from "@/features/document-processing/services/engine";
import { deleteDocument } from "@/features/documents/services/documents";
import { deleteStudySpace } from "@/features/study-spaces/services/studySpaces";
import { NotFoundError } from "@/lib/errors";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

type TestDocument = { id: string; studySpaceId: string; userId: string };
type TestJob = { id: string; lockToken: string | null };

function claimId(value: unknown): string | null {
  if (typeof value !== "object" || value === null || !("id" in value)) return null;
  return typeof value.id === "string" ? value.id : null;
}

function vector(length: number): string {
  return `[${Array.from({ length }, (_, index) => index / length).join(",")}]`;
}

describe("processing security and lease invariants", () => {
  let admin: SupabaseClient;
  let clientA: SupabaseClient;
  let clientB: SupabaseClient;
  let anon: SupabaseClient;
  let userAId = "";
  let userBId = "";
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    admin = createClient(supabaseUrl as string, serviceRoleKey as string, { auth: { persistSession: false, autoRefreshToken: false } });
    clientA = createClient(supabaseUrl as string, supabaseAnonKey as string, { auth: { persistSession: false, autoRefreshToken: false } });
    clientB = createClient(supabaseUrl as string, supabaseAnonKey as string, { auth: { persistSession: false, autoRefreshToken: false } });
    anon = createClient(supabaseUrl as string, supabaseAnonKey as string, { auth: { persistSession: false, autoRefreshToken: false } });

    const createdA = await admin.auth.admin.createUser({ email: `processing-invariants-a-${crypto.randomUUID()}@example.com`, password: "Password123!", email_confirm: true });
    const createdB = await admin.auth.admin.createUser({ email: `processing-invariants-b-${crypto.randomUUID()}@example.com`, password: "Password123!", email_confirm: true });
    if (!createdA.data.user || !createdB.data.user) throw new Error("Unable to create invariant test users.");
    userAId = createdA.data.user.id;
    userBId = createdB.data.user.id;
    createdUserIds.push(userAId, userBId);
    await clientA.auth.signInWithPassword({ email: createdA.data.user.email as string, password: "Password123!" });
    await clientB.auth.signInWithPassword({ email: createdB.data.user.email as string, password: "Password123!" });
  });

  afterAll(async () => {
    for (const id of createdUserIds) await admin.auth.admin.deleteUser(id);
  });

  async function createDocument(status = "pending", userId = userAId): Promise<TestDocument> {
    const spaceId = crypto.randomUUID();
    const documentId = crypto.randomUUID();
    const space = await admin.from("study_spaces").insert({ id: spaceId, user_id: userId, name: "Invariant space" });
    expect(space.error).toBeNull();
    const document = await admin.from("documents").insert({
      id: documentId,
      study_space_id: spaceId,
      user_id: userId,
      name: "Invariant PDF",
      original_filename: "invariant.pdf",
      mime_type: "application/pdf",
      file_size: 10,
      storage_path: `${userId}/${spaceId}/${documentId}.pdf`,
      source_type: "upload",
      processing_status: status,
    });
    expect(document.error).toBeNull();
    return { id: documentId, studySpaceId: spaceId, userId };
  }

  async function createJob(document: TestDocument, status = "queued", attempts = 0): Promise<TestJob> {
    const job = await admin.from("processing_jobs").insert({
      user_id: document.userId,
      document_id: document.id,
      job_type: "process_document",
      status,
      attempts,
      max_attempts: 3,
      run_after: new Date().toISOString(),
    }).select("id,lock_token").single();
    expect(job.error).toBeNull();
    if (!job.data) throw new Error("Unable to create processing job.");
    return { id: job.data.id, lockToken: job.data.lock_token };
  }

  async function insertChunk(document: TestDocument, index = 0, embedding: string | null = null) {
    const chunk = await admin.from("document_chunks").insert({
      document_id: document.id,
      study_space_id: document.studySpaceId,
      user_id: document.userId,
      chunk_index: index,
      content: `Synthetic chunk ${index}`,
      content_hash: crypto.createHash("sha256").update(`chunk-${index}`).digest("hex"),
      embedding,
    }).select("id").single();
    expect(chunk.error).toBeNull();
    if (!chunk.data) throw new Error("Unable to create chunk.");
    return chunk.data.id;
  }

  it("allows exactly one concurrent claim, holds the lease, reclaims after expiry, and times out over max attempts", async () => {
    const document = await createDocument();
    const job = await createJob(document);
    const claims = await Promise.all(Array.from({ length: 5 }, () => admin.rpc("claim_processing_job", { p_document_id: document.id, p_lease_seconds: 90 })));
    const winners = claims.filter((claim) => claim.error === null && claimId(claim.data));
    expect(winners).toHaveLength(1);
    const winnerId = claimId(winners[0]?.data);
    expect(winnerId).toBe(job.id);

    const held = await admin.rpc("claim_processing_job", { p_document_id: document.id, p_lease_seconds: 90 });
    expect(held.error).toBeNull();
    expect(claimId(held.data)).toBeNull();

    await admin.from("processing_jobs").update({ locked_until: "2000-01-01T00:00:00Z" }).eq("id", job.id);
    const reclaimed = await admin.rpc("claim_processing_job", { p_document_id: document.id, p_lease_seconds: 90 });
    expect(reclaimed.error).toBeNull();
    expect(claimId(reclaimed.data)).toBe(job.id);
    const attempts = await admin.from("processing_jobs").select("attempts").eq("id", job.id).single();
    expect(attempts.data?.attempts).toBe(1);

    await admin.from("processing_jobs").update({ attempts: 3, locked_until: "2000-01-01T00:00:00Z" }).eq("id", job.id);
    await insertChunk(document);
    const timedOut = await admin.rpc("claim_processing_job", { p_document_id: document.id, p_lease_seconds: 90 });
    expect(timedOut.error).toBeNull();
    expect(claimId(timedOut.data)).toBeNull();
    const failed = await admin.from("documents").select("processing_status,processing_error_code").eq("id", document.id).single();
    expect(failed.data?.processing_status).toBe("failed");
    expect(failed.data?.processing_error_code).toBe("PROCESSING_TIMEOUT");
    const chunks = await admin.from("document_chunks").select("id").eq("document_id", document.id);
    expect(chunks.data).toHaveLength(0);
  });

  it("denies every worker RPC to authenticated and anon roles", async () => {
    const calls = [
      () => clientA.rpc("claim_processing_job", { p_document_id: crypto.randomUUID(), p_lease_seconds: 90 }),
      () => clientA.rpc("set_chunk_embeddings", { p_job_id: crypto.randomUUID(), p_lock_token: crypto.randomUUID(), p_items: [] }),
      () => clientA.rpc("yield_processing_job", { p_job_id: crypto.randomUUID(), p_lock_token: crypto.randomUUID(), p_stage: "embed", p_progress: {} }),
      () => clientA.rpc("complete_processing_job", { p_job_id: crypto.randomUUID(), p_lock_token: crypto.randomUUID(), p_page_count: 1, p_chunk_count: 1, p_chunker_version: "test", p_embedding_model: "test" }),
      () => clientA.rpc("fail_processing_job", { p_job_id: crypto.randomUUID(), p_lock_token: crypto.randomUUID(), p_code: "UNKNOWN", p_message: "test", p_retryable: false, p_retry_delay_seconds: 0 }),
      () => clientA.rpc("embedding_chunks_used_since", { p_user_id: userAId, p_since: new Date(0).toISOString() }),
    ];
    for (const call of calls) expect((await call()).error).not.toBeNull();
    const anonCalls = [
      () => anon.rpc("claim_processing_job", { p_document_id: crypto.randomUUID(), p_lease_seconds: 90 }),
      () => anon.rpc("set_chunk_embeddings", { p_job_id: crypto.randomUUID(), p_lock_token: crypto.randomUUID(), p_items: [] }),
      () => anon.rpc("yield_processing_job", { p_job_id: crypto.randomUUID(), p_lock_token: crypto.randomUUID(), p_stage: "embed", p_progress: {} }),
      () => anon.rpc("complete_processing_job", { p_job_id: crypto.randomUUID(), p_lock_token: crypto.randomUUID(), p_page_count: 1, p_chunk_count: 1, p_chunker_version: "test", p_embedding_model: "test" }),
      () => anon.rpc("fail_processing_job", { p_job_id: crypto.randomUUID(), p_lock_token: crypto.randomUUID(), p_code: "UNKNOWN", p_message: "test", p_retryable: false, p_retry_delay_seconds: 0 }),
      () => anon.rpc("embedding_chunks_used_since", { p_user_id: userAId, p_since: new Date(0).toISOString() }),
    ];
    for (const call of anonCalls) expect((await call()).error).not.toBeNull();
  });

  it("supports owner retry and rejects cross-user, non-failed, and lifetime-capped retries", async () => {
    const failed = await createDocument("failed");
    await createJob(failed, "failed");
    const ownerRetry = await clientA.rpc("retry_document_processing", { p_document_id: failed.id });
    expect(ownerRetry.error).toBeNull();
    expect(claimId(ownerRetry.data)).not.toBeNull();

    const denied = await clientB.rpc("retry_document_processing", { p_document_id: failed.id });
    expect(denied.error).not.toBeNull();
    const pending = await createDocument("pending");
    const pendingRetry = await clientA.rpc("retry_document_processing", { p_document_id: pending.id });
    expect(pendingRetry.error).not.toBeNull();

    const capped = await createDocument("failed");
    for (let index = 0; index < 5; index += 1) await createJob(capped, "failed");
    const cappedRetry = await clientA.rpc("retry_document_processing", { p_document_id: capped.id });
    expect(cappedRetry.error).not.toBeNull();
  });

  it("rejects wrong lock tokens and complete validates chunks and counts", async () => {
    const document = await createDocument();
    const job = await createJob(document);
    const claimed = await admin.rpc("claim_processing_job", { p_document_id: document.id, p_lease_seconds: 90 });
    const token = claimId(claimed.data) ? (claimed.data as { lock_token: string }).lock_token : null;
    expect(token).not.toBeNull();
    const wrong = crypto.randomUUID();
    expect((await admin.rpc("set_chunk_embeddings", { p_job_id: job.id, p_lock_token: wrong, p_items: [] })).error).not.toBeNull();
    expect((await admin.rpc("yield_processing_job", { p_job_id: job.id, p_lock_token: wrong, p_stage: "embed", p_progress: {} })).error).not.toBeNull();
    expect((await admin.rpc("complete_processing_job", { p_job_id: job.id, p_lock_token: wrong, p_page_count: 1, p_chunk_count: 0, p_chunker_version: "test", p_embedding_model: "test" })).error).not.toBeNull();
    expect((await admin.rpc("fail_processing_job", { p_job_id: job.id, p_lock_token: wrong, p_code: "UNKNOWN", p_message: "test", p_retryable: false, p_retry_delay_seconds: 0 })).error).not.toBeNull();

    expect((await admin.rpc("complete_processing_job", { p_job_id: job.id, p_lock_token: token as string, p_page_count: 1, p_chunk_count: 0, p_chunker_version: "test", p_embedding_model: "test" })).error).not.toBeNull();
    await insertChunk(document);
    expect((await admin.rpc("complete_processing_job", { p_job_id: job.id, p_lock_token: token as string, p_page_count: 1, p_chunk_count: 1, p_chunker_version: "test", p_embedding_model: "test" })).error).not.toBeNull();
    await admin.from("document_chunks").update({ embedding: vector(768) }).eq("document_id", document.id);
    expect((await admin.rpc("complete_processing_job", { p_job_id: job.id, p_lock_token: token as string, p_page_count: 1, p_chunk_count: 2, p_chunker_version: "test", p_embedding_model: "test" })).error).not.toBeNull();
  });

  it("enforces composite scope and vector dimensions", async () => {
    const document = await createDocument();
    const mismatchUser = await admin.from("document_chunks").insert({
      document_id: document.id, study_space_id: document.studySpaceId, user_id: userBId,
      chunk_index: 0, content: "bad scope", content_hash: crypto.createHash("sha256").update("bad-user").digest("hex"),
    });
    expect(mismatchUser.error).not.toBeNull();
    const mismatchSpace = await admin.from("document_chunks").insert({
      document_id: document.id, study_space_id: crypto.randomUUID(), user_id: userAId,
      chunk_index: 0, content: "bad scope", content_hash: crypto.createHash("sha256").update("bad-space").digest("hex"),
    });
    expect(mismatchSpace.error).not.toBeNull();
    const badVector = await admin.from("document_chunks").insert({
      document_id: document.id, study_space_id: document.studySpaceId, user_id: userAId,
      chunk_index: 0, content: "bad vector", content_hash: crypto.createHash("sha256").update("bad-vector").digest("hex"), embedding: vector(767),
    });
    expect(badVector.error).not.toBeNull();
    const goodVector = await admin.from("document_chunks").insert({
      document_id: document.id, study_space_id: document.studySpaceId, user_id: userAId,
      chunk_index: 1, content: "good vector", content_hash: crypto.createHash("sha256").update("good-vector").digest("hex"), embedding: vector(768),
    });
    expect(goodVector.error).toBeNull();
  });

  it("isolates cross-user reads and blocks direct writes to protected tables", async () => {
    const document = await createDocument();
    await createJob(document);
    await insertChunk(document);
    const chunksB = await clientB.from("document_chunks").select("id").eq("document_id", document.id);
    const jobsB = await clientB.from("processing_jobs").select("id").eq("document_id", document.id);
    expect(chunksB.data).toHaveLength(0);
    expect(jobsB.data).toHaveLength(0);

    const random = crypto.randomUUID();
    await expect(processDocumentForUser({
      userDb: clientB, adminDb: admin, embedder: createFakeEmbeddingProvider(), userId: userBId,
      documentId: document.id, config: { maxPages: 300, maxExtractedChars: 1500000, maxChunks: 1500, dailyChunkLimit: 3000, sliceBudgetSeconds: 40, leaseSeconds: 90, embeddingBatchSize: 32 },
    })).rejects.toBeInstanceOf(NotFoundError);
    await expect(processDocumentForUser({
      userDb: clientB, adminDb: admin, embedder: createFakeEmbeddingProvider(), userId: userBId,
      documentId: random, config: { maxPages: 300, maxExtractedChars: 1500000, maxChunks: 1500, dailyChunkLimit: 3000, sliceBudgetSeconds: 40, leaseSeconds: 90, embeddingBatchSize: 32 },
    })).rejects.toBeInstanceOf(NotFoundError);

    expect((await clientA.from("document_chunks").insert({ document_id: document.id, study_space_id: document.studySpaceId, user_id: userAId, chunk_index: 2, content: "bad", content_hash: crypto.createHash("sha256").update("bad").digest("hex") })).error).not.toBeNull();
    expect((await clientA.from("processing_jobs").insert({ user_id: userAId, document_id: document.id, job_type: "process_document" })).error).not.toBeNull();
    expect((await clientA.from("usage_events").insert({ user_id: userAId, event_name: "test", metadata: {} })).error).not.toBeNull();
    expect((await clientA.from("document_chunks").update({ content: "bad" }).eq("document_id", document.id)).error).not.toBeNull();
    expect((await clientA.from("document_chunks").delete().eq("document_id", document.id)).error).not.toBeNull();
    expect((await clientA.from("processing_jobs").update({ status: "failed" }).eq("document_id", document.id)).error).not.toBeNull();
    expect((await clientA.from("processing_jobs").delete().eq("document_id", document.id)).error).not.toBeNull();
    expect((await clientA.from("usage_events").update({ event_name: "bad" }).eq("user_id", userAId)).error).not.toBeNull();
    expect((await clientA.from("usage_events").delete().eq("user_id", userAId)).error).not.toBeNull();
    expect((await clientA.from("documents").update({ processing_status: "ready" }).eq("id", document.id)).error).not.toBeNull();
  });

  it("cascades document and study-space data and removes storage objects", async () => {
    const document = await createDocument("processing");
    await createJob(document, "running");
    await insertChunk(document);
    const objectPath = `${document.userId}/${document.studySpaceId}/${document.id}.pdf`;
    const uploaded = await admin.storage.from("documents").upload(objectPath, Buffer.from("%PDF-1.4\n%%EOF"), { contentType: "application/pdf" });
    expect(uploaded.error).toBeNull();
    const deleted = await deleteDocument(clientA, userAId, document.id);
    expect(deleted.ok).toBe(true);
    expect((await admin.from("document_chunks").select("id").eq("document_id", document.id)).data).toHaveLength(0);
    expect((await admin.from("processing_jobs").select("id").eq("document_id", document.id)).data).toHaveLength(0);
    expect((await admin.storage.from("documents").list(`${document.userId}/${document.studySpaceId}`)).data).toHaveLength(0);

    const spaceDocument = await createDocument("processing");
    await createJob(spaceDocument, "running");
    await insertChunk(spaceDocument);
    const spaceObjectPath = `${spaceDocument.userId}/${spaceDocument.studySpaceId}/${spaceDocument.id}.pdf`;
    const spaceUploaded = await admin.storage.from("documents").upload(spaceObjectPath, Buffer.from("%PDF-1.4\n%%EOF"), { contentType: "application/pdf" });
    expect(spaceUploaded.error).toBeNull();
    const spaceDeleted = await deleteStudySpace(clientA, spaceDocument.studySpaceId);
    expect(spaceDeleted.ok).toBe(true);
    expect((await admin.from("document_chunks").select("id").eq("document_id", spaceDocument.id)).data).toHaveLength(0);
    expect((await admin.from("processing_jobs").select("id").eq("document_id", spaceDocument.id)).data).toHaveLength(0);
    expect((await admin.storage.from("documents").list(`${spaceDocument.userId}/${spaceDocument.studySpaceId}`)).data).toHaveLength(0);
  });
});
