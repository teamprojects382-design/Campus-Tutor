import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { performance } from "node:perf_hooks";

import { describe, expect, it } from "vitest";

import { cleanPdfPages } from "@/features/document-processing/services/clean";
import { chunkCleanedPages } from "@/features/document-processing/services/chunk";
import { extractPdfPages } from "@/features/document-processing/services/extract";

type PdfDocument = {
  addPage(): PdfDocument;
  fontSize(size: number): PdfDocument;
  text(value: string): PdfDocument;
  pipe(stream: fs.WriteStream): PdfDocument;
  end(): void;
};

type PdfDocumentConstructor = new (options: { autoFirstPage: boolean }) => PdfDocument;

const require = createRequire(import.meta.url);
const PDFDocument = require("pdfkit") as PdfDocumentConstructor;

function pgVectorBytes(): number {
  const sql = "select pg_column_size(('[' || repeat('0,',767) || '0]')::public.vector) as vector_bytes;";
  const sqlPath = path.join(os.tmpdir(), `campus-tutor-vector-${process.pid}.sql`);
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
  const parsed = JSON.parse(output.slice(start, end + 1)) as { rows?: Array<{ vector_bytes?: number | string }> };
  const value = Number(parsed.rows?.[0]?.vector_bytes);
  if (!Number.isFinite(value)) throw new Error("pgvector storage size was invalid.");
  return value;
}

async function generatePdf(outputPath: string, pageCount: number): Promise<void> {
  const stream = fs.createWriteStream(outputPath);
  const completed = new Promise<void>((resolve, reject) => {
    stream.on("finish", resolve);
    stream.on("error", reject);
  });
  const document = new PDFDocument({ autoFirstPage: false });
  document.pipe(stream);
  for (let page = 1; page <= pageCount; page += 1) {
    document.addPage();
    document.fontSize(10).text(
      `Page ${page}. Campus Tutor benchmark sentence with deterministic text for extraction, cleaning, and chunking. `
      + `This page contains enough repeated study material to exercise the document processing pipeline.`,
    );
  }
  document.end();
  await completed;
}

describe("processing benchmark", () => {
  it("measures a 300-page text PDF and computes a safe page cap", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "campus-tutor-processing-benchmark-"));
    const pdfPath = path.join(tempDir, "benchmark-300-page.pdf");
    try {
      await generatePdf(pdfPath, 300);
      const bytes = fs.readFileSync(pdfPath);
      const started = performance.now();
      const extracted = await extractPdfPages(new Uint8Array(bytes), { maxPages: 300, maxChars: 1_500_000 });
      expect(extracted.ok).toBe(true);
      if (!extracted.ok) throw extracted.error;
      const cleaned = cleanPdfPages(extracted.value.pages);
      const chunked = chunkCleanedPages(cleaned, 1500);
      expect(chunked.ok).toBe(true);
      if (!chunked.ok) throw chunked.error;
      const elapsedMs = performance.now() - started;

      const textBytes = chunked.value.reduce((sum, chunk) => sum + Buffer.byteLength(chunk.content, "utf8"), 0);
      const vectorBytesPerChunk = pgVectorBytes();
      const vectorBytes = chunked.value.length * vectorBytesPerChunk;
      const totalBytes = textBytes + vectorBytes;
      const safeBudgetSeconds = 40 / 3;
      const pageCap = Math.min(300, Math.max(1, Math.floor(300 * safeBudgetSeconds / (elapsedMs / 1000))));
      const freeDatabaseBytes = 500 * 1024 * 1024;
      const fitPages = Math.floor(freeDatabaseBytes / (totalBytes / 300));

      expect(chunked.value.length).toBeGreaterThan(0);
      expect(elapsedMs).toBeGreaterThan(0);
      process.stdout.write(`${JSON.stringify({
        machine: {
          platform: os.platform(),
          release: os.release(),
          arch: os.arch(),
          node: process.version,
          cpu: os.cpus()[0]?.model ?? "unknown",
          cpuCount: os.cpus().length,
          totalMemoryBytes: os.totalmem(),
        },
        benchmark: {
          pages: 300,
          elapsedMs,
          elapsedSeconds: elapsedMs / 1000,
          chunkCount: chunked.value.length,
          textBytes,
          vectorBytes,
          vectorBytesPerChunk,
          totalBytes,
          textBytesPerPage: textBytes / 300,
          vectorBytesPerPage: vectorBytes / 300,
          totalBytesPerPage: totalBytes / 300,
          sliceBudgetSeconds: 40,
          safetyMargin: 3,
          safeBudgetSeconds,
          pageCap,
          freeDatabaseBytes,
          fitPages,
        },
      })}\n`);
    } finally {
      if (fs.existsSync(pdfPath)) fs.unlinkSync(pdfPath);
      if (fs.existsSync(tempDir)) fs.rmdirSync(tempDir);
    }
  }, 120_000);
});
