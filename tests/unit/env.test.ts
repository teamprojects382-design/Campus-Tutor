import { describe, expect, it } from "vitest";
import { createEnvSchema } from "@/lib/env";

describe("env validation", () => {
  it("rejects invalid environment variables", () => {
    const result = createEnvSchema({
      NODE_ENV: "production",
      NEXT_PUBLIC_APP_URL: "https://example.com",
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key",
      SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
      AI_PROVIDER: "invalid-provider",
      AI_MODEL: "gpt-4o-mini",
      EMBEDDING_MODEL: "text-embedding-3-small",
      MAX_UPLOAD_SIZE_MB: "abc",
      MAX_GENERATIONS_PER_USER_PER_DAY: "50",
      LOG_LEVEL: "info",
    });

    expect(result.success).toBe(false);
  });

  it("accepts valid environment variables", () => {
    const result = createEnvSchema({
      NODE_ENV: "production",
      NEXT_PUBLIC_APP_URL: "https://example.com",
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key",
      SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
      AI_PROVIDER: "openai",
      AI_MODEL: "gpt-4",
      EMBEDDING_MODEL: "text-embedding-3-small",
      MAX_UPLOAD_SIZE_MB: "10",
      MAX_GENERATIONS_PER_USER_PER_DAY: "50",
      LOG_LEVEL: "info",
    });

    expect(result.success).toBe(true);
  });

  it("rejects an upload size above the 20 MB bucket limit", () => {
    const result = createEnvSchema({
      NODE_ENV: "production",
      NEXT_PUBLIC_APP_URL: "https://example.com",
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key",
      SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
      AI_PROVIDER: "openai",
      AI_MODEL: "gpt-4",
      EMBEDDING_MODEL: "text-embedding-3-small",
      MAX_UPLOAD_SIZE_MB: "21",
      MAX_DOCUMENTS_PER_STUDY_SPACE: "25",
      MAX_STORAGE_PER_USER_MB: "100",
      MAX_GENERATIONS_PER_USER_PER_DAY: "50",
      LOG_LEVEL: "info",
    });

    expect(result.success).toBe(false);
  });
});
