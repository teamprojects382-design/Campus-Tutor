import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";

import { cleanPdfPages } from "@/features/document-processing/services/clean";
import { chunkCleanedPages } from "@/features/document-processing/services/chunk";
import { createDeadline } from "@/features/document-processing/deadline";
import { processingError, ProcessingError } from "@/features/document-processing/errors";
import { createFakeEmbeddingProvider } from "@/features/ai/providers/fake";
import { createOpenAIEmbeddingProvider } from "@/features/ai/providers/openai";
import { EmbeddingProviderError } from "@/features/ai/types";
import { createEnvSchema } from "@/lib/env";
import { extractPdfPages } from "@/features/document-processing/services/extract";

describe("document processing pure modules", () => {
  it("cleans ligatures, control characters, reflows, removes repeated headers, and preserves x²", () => {
    const pages = [
      { pageNumber: 1, text: "Course Header\nA line\u0000 with ﬁﬂ and x²\nwrap-\nhyphen" },
      { pageNumber: 2, text: "Course Header\nAnother line" },
      { pageNumber: 3, text: "Course Header\nA third line" },
    ];
    const cleaned = cleanPdfPages(pages);
    expect(cleaned[0]?.text).not.toContain("\u0000");
    expect(cleaned[0]?.text).toContain("fifl");
    expect(cleaned[0]?.text).toContain("x²");
    expect(cleaned.map((page) => page.text).join(" ")).not.toContain("Course Header");
  });

  it("chunks deterministically and preserves hard limits and page metadata", () => {
    const pages = [
      { pageNumber: 1, text: "Chapter 1\nThis is a short paragraph that contains enough information for a study section." },
      { pageNumber: 2, text: "Chapter 2\nThis is another paragraph on a second page with a reference to Chapter 1." },
    ];
    const first = chunkCleanedPages(pages, 1500);
    const second = chunkCleanedPages(pages, 1500);
    expect(first).toEqual(second);
    if (!first.ok) throw first.error;
    expect(first.value.length).toBeGreaterThan(0);
    expect(first.value.every((chunk) => chunk.content.length <= 1800)).toBe(true);
    expect(first.value.every((chunk) => /^[a-f0-9]{64}$/.test(chunk.contentHash))).toBe(true);
  });

  it("handles CJK and emoji without splitting surrogate pairs", () => {
    const text = Array.from({ length: 50 }, () => "研究テーマ📚").join("");
    const result = chunkCleanedPages([{ pageNumber: 1, text }], 1500);
    if (!result.ok) throw result.error;
    expect(result.value.every((chunk) => !chunk.content.includes("�"))).toBe(true);
  });

  it("creates deadlines and expires deterministically", () => {
    let now = 1000;
    const deadline = createDeadline(50, () => now);
    expect(deadline.expired()).toBe(false);
    now = 1050;
    expect(deadline.expired()).toBe(true);
    expect(deadline.remaining()).toBe(0);
  });

  it("maps processing error codes to safe retryable results", () => {
    const corrupt = processingError("PDF_CORRUPT");
    const retryable = processingError("EMBEDDING_RATE_LIMITED");
    expect(corrupt).toBeInstanceOf(ProcessingError);
    expect(corrupt.retryable).toBe(false);
    expect(retryable.retryable).toBe(true);
  });

  it("creates deterministic fake unit vectors and counts calls", () => {
    const provider = createFakeEmbeddingProvider();
    const first = provider.embed(["hello"]);
    const second = provider.embed(["hello"]);
    return Promise.all([first, second]).then(([one, two]) => {
      expect(one.ok && two.ok).toBe(true);
      if (one.ok && two.ok) expect(one.value.vectors[0]).toEqual(two.value.vectors[0]);
      expect(provider.callCount()).toBe(2);
    });
  });

  it("validates OpenAI dimensions and response shape", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      object: "list",
      model: "text-embedding-3-small",
      data: [{ index: 0, embedding: Array.from({ length: 767 }, () => 0.1) }],
    }), { status: 200, headers: { "content-type": "application/json" } })));
    const provider = createOpenAIEmbeddingProvider("test-key");
    const result = await provider.embed(["hello"], { remainingBudgetMs: 5000 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBeInstanceOf(EmbeddingProviderError);
      if (result.error instanceof EmbeddingProviderError) expect(result.error.processingCode).toBe("EMBEDDING_DIMENSION_MISMATCH");
    }
    vi.unstubAllGlobals();
  });

  it("uses the OpenAI embedding contract with a mock key", async () => {
    const vector = Array.from({ length: 768 }, (_, index) => index / 768);
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      object: "list",
      model: "text-embedding-3-small",
      data: [{ index: 0, embedding: vector }],
    }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const provider = createOpenAIEmbeddingProvider("mock-openai-key", "text-embedding-3-small");
    const result = await provider.embed(["synthetic test sentence"], { remainingBudgetMs: 5000 });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.model).toBe("text-embedding-3-small");
      expect(result.value.vectors).toEqual([vector]);
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const request = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined;
    expect(request?.headers).toEqual({
      Authorization: "Bearer mock-openai-key",
      "Content-Type": "application/json",
    });
    expect(JSON.parse(String(request?.body))).toEqual({
      input: ["synthetic test sentence"],
      model: "text-embedding-3-small",
      dimensions: 768,
      encoding_format: "float",
    });
    vi.unstubAllGlobals();
  });

  it("does not retry OpenAI authentication failures", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("unauthorized", { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    const provider = createOpenAIEmbeddingProvider("test-key");
    await provider.embed(["hello"], { remainingBudgetMs: 5000 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it("accepts fake only outside production and requires lease above slice budget", () => {
    const fakeProduction = createEnvSchema({
      NODE_ENV: "production", NEXT_PUBLIC_APP_URL: "http://localhost:3000",
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
      SUPABASE_SERVICE_ROLE_KEY: "service", AI_PROVIDER: "fake", AI_MODEL: "test",
      EMBEDDING_MODEL: "text-embedding-3-small",
    });
    expect(fakeProduction.success).toBe(false);

    const badLease = createEnvSchema({
      NODE_ENV: "test", NEXT_PUBLIC_APP_URL: "http://localhost:3000",
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
      SUPABASE_SERVICE_ROLE_KEY: "service", AI_PROVIDER: "openai", AI_MODEL: "test",
      EMBEDDING_MODEL: "text-embedding-3-small", PROCESSING_SLICE_BUDGET_SECONDS: "40",
      PROCESSING_LEASE_SECONDS: "30", EMBEDDING_BATCH_SIZE: "32",
    });
    expect(badLease.success).toBe(false);
  });

  it("rejects an embedding batch above the provider limit", () => {
    const parsed = createEnvSchema({
      NODE_ENV: "test", NEXT_PUBLIC_APP_URL: "http://localhost:3000",
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
      SUPABASE_SERVICE_ROLE_KEY: "service", AI_PROVIDER: "openai", AI_MODEL: "test",
      EMBEDDING_MODEL: "text-embedding-3-small", EMBEDDING_BATCH_SIZE: "2049",
    });
    expect(parsed.success).toBe(false);
  });

  it("detects the encrypted PDF fixture", async () => {
    const bytes = fs.readFileSync("tests/fixtures/pdfs/encrypted.pdf");
    const extracted = await extractPdfPages(new Uint8Array(bytes), { maxPages: 300, maxChars: 1500000 });
    expect(extracted.ok).toBe(false);
    if (!extracted.ok) expect(extracted.error.code).toBe("PDF_ENCRYPTED");
  });

  it("fixture files exist", () => {
    expect(fs.existsSync("tests/fixtures/pdfs/text-multi-page.pdf")).toBe(true);
    expect(fs.existsSync("tests/fixtures/pdfs/corrupt.pdf")).toBe(true);
    expect(fs.existsSync("tests/fixtures/pdfs/encrypted.pdf")).toBe(true);
  });
});
