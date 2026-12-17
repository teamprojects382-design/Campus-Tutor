import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createStudySpace } from "@/features/study-spaces/services/studySpaces";
import { abortUpload, createDownloadUrl, createUploadIntent, finalizeUpload, listDocuments, renameDocument } from "@/features/documents/services/documents";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const hasLocalSupabase = Boolean(supabaseUrl && supabaseAnonKey && serviceRoleKey);

const tinyPdf = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n");

describe.runIf(hasLocalSupabase)("document rls and storage", () => {
  let admin: SupabaseClient;
  let clientA: SupabaseClient;
  let clientB: SupabaseClient;
  let userAId = "";
  let userBId = "";

  beforeAll(async () => {
    admin = createClient(supabaseUrl as string, serviceRoleKey as string, { auth: { persistSession: false, autoRefreshToken: false } });
    clientA = createClient(supabaseUrl as string, supabaseAnonKey as string, { auth: { persistSession: false, autoRefreshToken: false } });
    clientB = createClient(supabaseUrl as string, supabaseAnonKey as string, { auth: { persistSession: false, autoRefreshToken: false } });

    const createdA = await admin.auth.admin.createUser({ email: "documents-a@example.com", password: "Password123!", email_confirm: true });
    const createdB = await admin.auth.admin.createUser({ email: "documents-b@example.com", password: "Password123!", email_confirm: true });
    if (!createdA.data.user || !createdB.data.user) throw new Error("Unable to create document test users.");
    userAId = createdA.data.user.id;
    userBId = createdB.data.user.id;

    await clientA.auth.signInWithPassword({ email: "documents-a@example.com", password: "Password123!" });
    await clientB.auth.signInWithPassword({ email: "documents-b@example.com", password: "Password123!" });
  });

  afterAll(async () => {
    if (userAId) await admin.auth.admin.deleteUser(userAId);
    if (userBId) await admin.auth.admin.deleteUser(userBId);
  });

  it("creates an upload intent and finalizes a real private object", async () => {
    const space = await createStudySpace(clientA, userAId, { name: "Documents", courseCode: null, description: null });
    expect(space.ok).toBe(true);
    if (!space.ok) return;

    const intent = await createUploadIntent(clientA, userAId, {
      studySpaceId: space.value.id,
      filename: "lecture.pdf",
      declaredSize: tinyPdf.byteLength,
      mimeType: "application/pdf",
    });
    expect(intent.ok).toBe(true);
    if (!intent.ok) return;

    expect(intent.value.path).toBe(`${userAId}/${space.value.id}/${intent.value.documentId}.pdf`);

    const uploaded = await clientA.storage
      .from("documents")
      .uploadToSignedUrl(intent.value.path, intent.value.token, tinyPdf, { contentType: "application/pdf", upsert: false });
    expect(uploaded.error).toBeNull();

    const finalized = await finalizeUpload(clientA, userAId, intent.value.documentId);
    expect(finalized.ok).toBe(true);
    if (finalized.ok) {
      expect(finalized.value.processingStatus).toBe("pending");
      expect(finalized.value.fileSize).toBe(tinyPdf.byteLength);
    }
  });

  it("isolates users and blocks cross-owner actions", async () => {
    const space = await createStudySpace(clientA, userAId, { name: "Private", courseCode: null, description: null });
    expect(space.ok).toBe(true);
    if (!space.ok) return;

    const intent = await createUploadIntent(clientA, userAId, {
      studySpaceId: space.value.id,
      filename: "private.pdf",
      declaredSize: tinyPdf.byteLength,
      mimeType: "application/pdf",
    });
    expect(intent.ok).toBe(true);
    if (!intent.ok) return;

    const listB = await listDocuments(clientB, userBId, space.value.id);
    expect(listB.ok).toBe(true);
    if (listB.ok) expect(listB.value).toHaveLength(0);

    const downloadB = await createDownloadUrl(clientB, userBId, intent.value.documentId);
    expect(downloadB.ok).toBe(false);

    const abortB = await abortUpload(clientB, userBId, intent.value.documentId);
    expect(abortB.ok).toBe(false);

    const renameB = await renameDocument(clientB, userBId, { id: intent.value.documentId, name: "Hacked" });
    expect(renameB.ok).toBe(false);

    await abortUpload(clientA, userAId, intent.value.documentId);
  });

  it("rejects a second intent for a random cross-owner space", async () => {
    const intent = await createUploadIntent(clientB, userBId, {
      studySpaceId: "550e8400-e29b-41d4-a716-446655440000",
      filename: "missing.pdf",
      declaredSize: tinyPdf.byteLength,
      mimeType: "application/pdf",
    });
    expect(intent.ok).toBe(false);
  });
});
