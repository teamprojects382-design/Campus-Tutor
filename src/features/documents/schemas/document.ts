import { z } from "zod";

export const documentIdSchema = z.string().uuid();

export const uploadIntentSchema = z
  .object({
    studySpaceId: z.string().uuid(),
    filename: z
      .string()
      .superRefine((value, ctx) => {
        if (/[\\/\u0000-\u001F\u007F-\u009F\u202A-\u202E]/.test(value)) {
          ctx.addIssue({ code: "custom", message: "Filename contains unsupported characters." });
        }
      })
      .transform((value) => value.normalize("NFC").trim()),
    declaredSize: z.coerce.number().int().positive(),
    mimeType: z.literal("application/pdf"),
    contentHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.filename.length < 1 || value.filename.length > 255) {
      ctx.addIssue({ code: "custom", path: ["filename"], message: "Filename must contain 1 to 255 characters." });
    }
    if (!/\.pdf$/i.test(value.filename)) {
      ctx.addIssue({ code: "custom", path: ["filename"], message: "Only PDF files are supported." });
    }
    const maxBytes = 20 * 1024 * 1024; // 20 MB limit
    if (value.declaredSize > maxBytes) {
      ctx.addIssue({ code: "custom", path: ["declaredSize"], message: "The file exceeds the upload limit." });
    }
  });

export const documentRowSchema = z.object({
  id: z.string().uuid(),
  study_space_id: z.string().uuid(),
  user_id: z.string().uuid(),
  name: z.string().min(1).max(100),
  original_filename: z.string().min(1).max(255).nullable(),
  mime_type: z.literal("application/pdf").nullable(),
  file_size: z.number().int().positive().nullable(),
  storage_path: z.string().nullable(),
  source_type: z.enum(["upload", "paste", "url"]),
  source_url: z.string().nullable(),
  processing_status: z.enum(["uploading", "pending", "processing", "ready", "failed"]),
  processing_error: z.string().max(1000).nullable(),
  processing_error_code: z.string().nullable().optional(),
  page_count: z.number().int().nonnegative().nullable().optional(),
  chunk_count: z.number().int().nonnegative().nullable().optional(),
  content_hash: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

export const renameDocumentSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(100),
});

export function buildStoragePath(userId: string, studySpaceId: string, documentId: string): string {
  const parsed = z.tuple([z.string().uuid(), z.string().uuid(), z.string().uuid()]).safeParse([
    userId,
    studySpaceId,
    documentId,
  ]);
  if (!parsed.success) {
    throw new Error("Invalid document storage identifiers.");
  }
  return `${parsed.data[0]}/${parsed.data[1]}/${parsed.data[2]}.pdf`;
}

export function isPdfMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 5) return false;
  return String.fromCharCode(
    bytes[0] ?? 0,
    bytes[1] ?? 0,
    bytes[2] ?? 0,
    bytes[3] ?? 0,
    bytes[4] ?? 0,
  ) === "%PDF-";
}
