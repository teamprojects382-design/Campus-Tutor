import fs from "node:fs";
import process from "node:process";

const envLocalPath = ".env.local";
if (fs.existsSync(envLocalPath)) {
  process.loadEnvFile(envLocalPath);
}

const required = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "NEXT_PUBLIC_APP_URL",
  "AI_MODEL",
  "EMBEDDING_MODEL",
] as const;

const missing = required.filter((name) => !process.env[name]);
if (missing.length > 0) {
  throw new Error(`Missing required integration environment variables: ${missing.join(", ")}`);
}
