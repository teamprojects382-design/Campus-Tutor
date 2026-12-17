import { describe, expect, it } from "vitest";

import { buildStoragePath, isPdfMagicBytes, renameDocumentSchema, uploadIntentSchema } from "@/features/documents/schemas/document";

const userId = "11111111-1111-4111-8111-111111111111";
const spaceId = "22222222-2222-4222-8222-222222222222";
const documentId = "33333333-3333-4333-8333-333333333333";

describe("document upload schemas", () => {
  it("normalizes filenames and accepts PDF metadata", () => {
    const parsed = uploadIntentSchema.parse({
      studySpaceId: spaceId,
      filename: "  notes.PDF  ",
      declaredSize: 1024,
      mimeType: "application/pdf",
    });
    expect(parsed.filename).toBe("notes.PDF");
  });

  it("rejects traversal, control characters, wrong extensions, and invalid hashes", () => {
    for (const filename of ["../x.pdf", "a/b.pdf", "bad\u0000.pdf", "x.pdf.exe", "x.txt", "x".repeat(256) + ".pdf"]) {
      expect(uploadIntentSchema.safeParse({ studySpaceId: spaceId, filename, declaredSize: 1, mimeType: "application/pdf" }).success).toBe(false);
    }
    expect(uploadIntentSchema.safeParse({
      studySpaceId: spaceId,
      filename: "notes.pdf",
      declaredSize: 1,
      mimeType: "application/pdf",
      contentHash: "G".repeat(64),
    }).success).toBe(false);
  });

  it("rejects wrong MIME, zero size, and over-limit size", () => {
    expect(uploadIntentSchema.safeParse({ studySpaceId: spaceId, filename: "x.pdf", declaredSize: 1, mimeType: "text/plain" }).success).toBe(false);
    expect(uploadIntentSchema.safeParse({ studySpaceId: spaceId, filename: "x.pdf", declaredSize: 0, mimeType: "application/pdf" }).success).toBe(false);
    expect(uploadIntentSchema.safeParse({ studySpaceId: spaceId, filename: "x.pdf", declaredSize: 21 * 1024 * 1024, mimeType: "application/pdf" }).success).toBe(false);
  });

  it("builds only UUID-safe storage paths", () => {
    expect(buildStoragePath(userId, spaceId, documentId)).toBe(`${userId}/${spaceId}/${documentId}.pdf`);
    expect(() => buildStoragePath("not-a-uuid", spaceId, documentId)).toThrow();
  });

  it("checks PDF magic bytes", () => {
    expect(isPdfMagicBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]))).toBe(true);
    expect(isPdfMagicBytes(new Uint8Array([0x48, 0x65, 0x6c, 0x6c, 0x6f]))).toBe(false);
  });

  it("validates rename names", () => {
    expect(renameDocumentSchema.safeParse({ id: documentId, name: "Lecture notes" }).success).toBe(true);
    expect(renameDocumentSchema.safeParse({ id: documentId, name: "" }).success).toBe(false);
  });
});
