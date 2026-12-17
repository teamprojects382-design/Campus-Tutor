export type ProcessingErrorCode =
  | "PDF_CORRUPT" | "PDF_ENCRYPTED" | "NO_TEXT_LAYER"
  | "TOO_MANY_PAGES" | "TOO_MUCH_TEXT" | "TOO_MANY_CHUNKS"
  | "STORAGE_READ_FAILED" | "EMBEDDING_FAILED" | "EMBEDDING_RATE_LIMITED"
  | "EMBEDDING_DIMENSION_MISMATCH" | "DAILY_LIMIT_REACHED"
  | "PROCESSING_TIMEOUT" | "PROCESSING_UNAVAILABLE" | "UNKNOWN";

export class ProcessingError extends Error {
  constructor(
    readonly code: ProcessingErrorCode,
    readonly retryable: boolean,
    readonly safeMessage: string,
  ) {
    super(safeMessage);
    this.name = "ProcessingError";
  }
}

export function processingError(code: ProcessingErrorCode): ProcessingError {
  const table: Record<ProcessingErrorCode, { retryable: boolean; message: string }> = {
    PDF_CORRUPT: { retryable: false, message: "This PDF appears damaged and could not be opened." },
    PDF_ENCRYPTED: { retryable: false, message: "This PDF is password protected." },
    NO_TEXT_LAYER: { retryable: false, message: "This PDF contains no readable text. Add an OCR text layer and retry." },
    TOO_MANY_PAGES: { retryable: false, message: "This PDF has too many pages for processing." },
    TOO_MUCH_TEXT: { retryable: false, message: "This PDF contains too much text for processing." },
    TOO_MANY_CHUNKS: { retryable: false, message: "This PDF creates too many study sections." },
    STORAGE_READ_FAILED: { retryable: true, message: "The uploaded PDF could not be read. Please retry." },
    EMBEDDING_FAILED: { retryable: true, message: "Study indexing is temporarily unavailable. Please retry." },
    EMBEDDING_RATE_LIMITED: { retryable: true, message: "Study indexing is busy. Please retry shortly." },
    EMBEDDING_DIMENSION_MISMATCH: { retryable: false, message: "Study indexing could not use the generated vectors." },
    DAILY_LIMIT_REACHED: { retryable: true, message: "Today's study indexing limit was reached. Please retry later." },
    PROCESSING_TIMEOUT: { retryable: true, message: "Processing timed out. Please retry." },
    PROCESSING_UNAVAILABLE: { retryable: true, message: "Study processing is temporarily unavailable. Please retry." },
    UNKNOWN: { retryable: false, message: "This PDF could not be processed." },
  };
  const entry = table[code];
  return new ProcessingError(code, entry.retryable, entry.message);
}
