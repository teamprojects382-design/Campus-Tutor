import { extractText } from "unpdf";

import type { Result } from "@/lib/result";
import { err, ok } from "@/lib/result";
import { processingError, type ProcessingError } from "@/features/document-processing/errors";

export type ExtractedPdf = {
  pages: Array<{ pageNumber: number; text: string }>;
};

export async function extractPdfPages(
  bytes: Uint8Array,
  limits: { maxPages: number; maxChars: number },
): Promise<Result<ExtractedPdf, ProcessingError>> {
  try {
    const extracted = await extractText(
      { data: bytes, disableFontFace: true },
      { mergePages: false },
    );
    if (extracted.totalPages > limits.maxPages) {
      return err(processingError("TOO_MANY_PAGES"));
    }

    const pages = extracted.text.map((text, index) => ({ pageNumber: index + 1, text }));
    const totalChars = pages.reduce((sum, page) => sum + page.text.length, 0);
    if (totalChars > limits.maxChars) {
      return err(processingError("TOO_MUCH_TEXT"));
    }

    const sparsePages = pages.filter((page) => page.text.replace(/\s/g, "").length < 20).length;
    if (pages.length > 0 && sparsePages / pages.length > 0.8) {
      return err(processingError("NO_TEXT_LAYER"));
    }

    return ok({ pages });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name.includes("Password") || name.includes("Encrypted")) {
      return err(processingError("PDF_ENCRYPTED"));
    }
    if (name.includes("InvalidPDF") || name.includes("FormatError") || name.includes("Unknown")) {
      return err(processingError("PDF_CORRUPT"));
    }
    return err(processingError("PDF_CORRUPT"));
  }
}
