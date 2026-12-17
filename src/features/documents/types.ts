export type DocumentStatus = "uploading" | "pending" | "processing" | "ready" | "failed";

export type Document = {
  id: string;
  studySpaceId: string;
  userId: string;
  name: string;
  originalFilename: string | null;
  mimeType: string | null;
  fileSize: number | null;
  storagePath: string | null;
  sourceType: "upload" | "paste" | "url";
  sourceUrl: string | null;
  processingStatus: DocumentStatus;
  processingError: string | null;
  processingErrorCode: string | null;
  pageCount: number | null;
  chunkCount: number | null;
  contentHash: string | null;
  createdAt: string;
  updatedAt: string;
};
