import { createHash } from "node:crypto";

import type { ProcessingError } from "@/features/document-processing/errors";
import { processingError } from "@/features/document-processing/errors";
import type { Result } from "@/lib/result";
import { err, ok } from "@/lib/result";

export type Chunk = {
  chunkIndex: number;
  content: string;
  contentHash: string;
  pageNumber: number;
  section: string | null;
  tokenEstimate: number;
  metadata: { page_end: number };
};

const TARGET = 1200;
const HARD_MAX = 1800;
const MIN = 200;
const OVERLAP = 150;

function isHeading(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 200 || /[.!?:]$/.test(trimmed)) return false;
  return /^(\d+[.)]|[A-Z][\w -]{2,}$)/.test(trimmed);
}

function splitCodePoints(text: string, limit: number): string[] {
  const characters = Array.from(text);
  const parts: string[] = [];
  for (let index = 0; index < characters.length; index += limit) {
    parts.push(characters.slice(index, index + limit).join(""));
  }
  return parts;
}

function overlapText(text: string): string {
  const tail = text.slice(-OVERLAP * 2);
  const sentence = tail.match(/[^.!?]*[.!?](?:\s|$)/g);
  if (sentence && sentence.length > 0) return sentence.at(-1)?.trim() ?? "";
  const characters = Array.from(tail);
  return characters.slice(-Math.min(OVERLAP, characters.length)).join("");
}

export function chunkCleanedPages(
  pages: Array<{ pageNumber: number; text: string }>,
  maxChunks: number,
): Result<Chunk[], ProcessingError> {
  const units: Array<{ text: string; pageNumber: number; section: string | null }> = [];
  let currentSection: string | null = null;

  for (const page of pages) {
    for (const rawLine of page.text.split(/\n+/)) {
      const line = rawLine.trim();
      if (!line) continue;
      if (isHeading(line)) {
        currentSection = line;
        continue;
      }
      units.push({ text: line, pageNumber: page.pageNumber, section: currentSection });
    }
  }

  const chunks: Chunk[] = [];
  let text = "";
  let firstPage = 1;
  let lastPage = 1;
  let section: string | null = null;

  const emit = (content: string, pageStart: number, pageEnd: number, heading: string | null) => {
    const normalized = content.replace(/\s+/g, " ").trim();
    if (!normalized) return;
    const hash = createHash("sha256").update(normalized, "utf8").digest("hex");
    if (chunks.some((chunk) => chunk.contentHash === hash)) return;
    chunks.push({
      chunkIndex: chunks.length,
      content: normalized,
      contentHash: hash,
      pageNumber: pageStart,
      section: heading,
      tokenEstimate: Math.ceil(Array.from(normalized).length / 4),
      metadata: { page_end: pageEnd },
    });
  };

  for (const unit of units) {
    if (!text) {
      firstPage = unit.pageNumber;
      section = unit.section;
    }
    lastPage = unit.pageNumber;

    const candidate = text ? `${text} ${unit.text}` : unit.text;
    if (Array.from(candidate).length <= TARGET) {
      text = candidate;
      continue;
    }

    if (Array.from(text).length >= MIN) {
      emit(text, firstPage, lastPage, section);
      const overlap = overlapText(text);
      text = overlap ? `${overlap} ${unit.text}` : unit.text;
      firstPage = unit.pageNumber;
      section = unit.section;
    } else {
      const pieces = splitCodePoints(candidate, HARD_MAX);
      for (const piece of pieces) emit(piece, firstPage, unit.pageNumber, section);
      text = "";
    }

    if (Array.from(text).length > HARD_MAX) {
      const pieces = splitCodePoints(text, HARD_MAX);
      text = pieces.pop() ?? "";
      for (const piece of pieces) emit(piece, firstPage, lastPage, section);
    }
  }

  if (text) {
    if (Array.from(text).length < MIN && chunks.length > 0) {
      const previous = chunks[chunks.length - 1];
      if (previous && Array.from(`${previous.content} ${text}`).length <= HARD_MAX) {
        previous.content = `${previous.content} ${text}`.trim();
        previous.contentHash = createHash("sha256").update(previous.content, "utf8").digest("hex");
        previous.tokenEstimate = Math.ceil(Array.from(previous.content).length / 4);
        previous.metadata.page_end = lastPage;
      } else {
        emit(text, firstPage, lastPage, section);
      }
    } else {
      emit(text, firstPage, lastPage, section);
    }
  }

  chunks.forEach((chunk, index) => { chunk.chunkIndex = index; });
  if (chunks.length === 0) return err(processingError("NO_TEXT_LAYER"));
  if (chunks.length > maxChunks) return err(processingError("TOO_MANY_CHUNKS"));
  if (chunks.some((chunk) => chunk.content.length === 0 || chunk.content.length > HARD_MAX)) {
    return err(processingError("TOO_MANY_CHUNKS"));
  }
  return ok(chunks);
}
