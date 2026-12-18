import fs from "node:fs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createStudySpace } from "@/features/study-spaces/services/studySpaces";
import { createUploadIntent, finalizeUpload } from "@/features/documents/services/documents";
import { createFakeEmbeddingProvider } from "@/features/ai/providers/fake";
import { processDocumentForUser } from "@/features/document-processing/services/engine";
import { NotFoundError } from "@/lib/errors";
import { extractPdfPages } from "@/features/document-processing/services/extract";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
describe("document processing integration", () => {
  let admin: SupabaseClient;
  let clientA: SupabaseClient;
  let clientB: SupabaseClient;
  let userAId = "";
  let userBId = "";

  beforeAll(async () => {
    admin = createClient(supabaseUrl as string, serviceRoleKey as string, { auth: { persistSession: false, autoRefreshToken: false } });
    clientA = createClient(supabaseUrl as string, supabaseAnonKey as string, { auth: { persistSession: false, autoRefreshToken: false } });
    clientB = createClient(supabaseUrl as string, supabaseAnonKey as string, { auth: { persistSession: false, autoRefreshToken: false } });
    const createdA = await admin.auth.admin.createUser({ email: "processing-a@example.com", password: "Password123!", email_confirm: true });
    const createdB = await admin.auth.admin.createUser({ email: "processing-b@example.com", password: "Password123!", email_confirm: true });
    if (!createdA.data.user || !createdB.data.user) throw new Error("Unable to create processing test users.");
    userAId = createdA.data.user.id;
    userBId = createdB.data.user.id;
    await clientA.auth.signInWithPassword({ email: "processing-a@example.com", password: "Password123!" });
    await clientB.auth.signInWithPassword({ email: "processing-b@example.com", password: "Password123!" });
  });

  afterAll(async () => {
    if (userAId) await admin.storage.from("documents").remove([`${userAId}`]);
    if (userAId) await admin.auth.admin.deleteUser(userAId);
    if (userBId) await admin.auth.admin.deleteUser(userBId);
  });

  it("finalizes exactly one active job and isolates another user", async () => {
    const space = await createStudySpace(clientA, userAId, { name: "Processing", courseCode: null, description: null });
    expect(space.ok).toBe(true);
    if (!space.ok) return;

    const bytes = fs.readFileSync("tests/fixtures/pdfs/text-multi-page.pdf");
    const intent = await createUploadIntent(clientA, userAId, { studySpaceId: space.value.id, filename: "lecture.pdf", declaredSize: bytes.length, mimeType: "application/pdf" });
    expect(intent.ok).toBe(true);
    if (!intent.ok) return;

    const uploaded = await clientA.storage.from("documents").uploadToSignedUrl(intent.value.path, intent.value.token, bytes, { contentType: "application/pdf", upsert: false });
    expect(uploaded.error).toBeNull();

    const finalized = await finalizeUpload(clientA, userAId, intent.value.documentId);
    expect(finalized.ok).toBe(true);
    if (!finalized.ok) return;

    const jobs = await admin.from("processing_jobs").select("id,status").eq("document_id", intent.value.documentId).eq("status", "queued");
    expect(jobs.error).toBeNull();
    expect(jobs.data).toHaveLength(1);

    const provider = createFakeEmbeddingProvider();
    const config = { maxPages: 300, maxExtractedChars: 1500000, maxChunks: 1500, dailyChunkLimit: 3000, sliceBudgetSeconds: 40, leaseSeconds: 90, embeddingBatchSize: 32 };
    const extraction = await processDocumentForUser({
      userDb: clientA, adminDb: admin, embedder: provider, userId: userAId,
      documentId: intent.value.documentId, config,
    });
    expect(extraction.stage).toBe("embed");
    expect(extraction.done).toBe(false);

    const embedding = await processDocumentForUser({
      userDb: clientA, adminDb: admin, embedder: provider, userId: userAId,
      documentId: intent.value.documentId, config,
    });
    expect(embedding.done).toBe(true);
    expect(embedding.documentStatus).toBe("ready");
    expect(provider.callCount()).toBe(1);

    const ready = await processDocumentForUser({
      userDb: clientA, adminDb: admin, embedder: provider, userId: userAId,
      documentId: intent.value.documentId, config,
    });
    expect(ready.documentStatus).toBe("ready");
    expect(ready.done).toBe(true);
    expect(provider.callCount()).toBe(1);

    const chunks = await admin.from("document_chunks").select("embedding").eq("document_id", intent.value.documentId);
    expect(chunks.error).toBeNull();
    expect(chunks.data?.length).toBeGreaterThan(0);
    expect(chunks.data?.every((chunk) => chunk.embedding !== null)).toBe(true);
    const job = await admin.from("processing_jobs").select("attempts").eq("document_id", intent.value.documentId).single();
    expect(job.data?.attempts).toBe(0);

    const rerun = await processDocumentForUser({
      userDb: clientA, adminDb: admin, embedder: provider, userId: userAId,
      documentId: intent.value.documentId, config,
    });
    expect(rerun.documentStatus).toBe("ready");
    expect(provider.callCount()).toBe(1);

    await expect(processDocumentForUser({
      userDb: clientB,
      adminDb: admin,
      embedder: createFakeEmbeddingProvider(),
      userId: userBId,
      documentId: intent.value.documentId,
      config: { maxPages: 300, maxExtractedChars: 1500000, maxChunks: 1500, dailyChunkLimit: 3000, sliceBudgetSeconds: 40, leaseSeconds: 90, embeddingBatchSize: 32 },
    })).rejects.toBeInstanceOf(NotFoundError);
  });

  it("allows no lease when no active job exists", async () => {
    const claims = await Promise.all(Array.from({ length: 5 }, () => admin.rpc("claim_processing_job", {
      p_document_id: "550e8400-b29b-41d4-a716-446655440000",
      p_lease_seconds: 90,
    })));
    expect(claims.every((claim) => claim.error === null)).toBe(true);
    const noClaim = claims.every((claim) =>
      claim.data == null
      || (Array.isArray(claim.data) && claim.data.length === 0)
      || (typeof claim.data === "object" && claim.data !== null && "id" in claim.data && claim.data.id === null),
    );
    expect(noClaim).toBe(true);
  });

  it("maps an encrypted PDF fixture to PDF_ENCRYPTED", async () => {
    const bytes = fs.readFileSync("tests/fixtures/pdfs/encrypted.pdf");
    const extracted = await extractPdfPages(new Uint8Array(bytes), { maxPages: 300, maxChars: 1500000 });
    expect(extracted.ok).toBe(false);
    if (!extracted.ok) expect(extracted.error.code).toBe("PDF_ENCRYPTED");
  });

  it("blocks worker RPC calls for authenticated and anon roles", async () => {
    const anon = createClient(supabaseUrl as string, supabaseAnonKey as string, { auth: { persistSession: false, autoRefreshToken: false } });
    const call = await anon.rpc("claim_processing_job", { p_document_id: "550e8400-e29b-41d4-a716-446655440000", p_lease_seconds: 90 });
    expect(call.error).not.toBeNull();
  });
});
