# Document Processing

## Verified facts

Verified 2026-12-17.

- Vercel Hobby allows up to 300 seconds per Function and 300-second maximum for Node.js deployments, with Fluid compute reuse: https://vercel.com/docs/functions/limitations and https://vercel.com/docs/functions/configuring-functions/duration. The 40-second processing slice is comfortably below the limit.
- Vercel request body limits depend on deployment mode and were not implemented here because processing is triggered after PDF upload to Storage, not by uploading PDF bytes to the Route Handler. The route uses no request body.
- Cron frequency limits are not used; there is no cron worker in this phase.
- Supabase Free includes 500 MB database, 1 GB file storage, and pauses free projects after inactivity: https://supabase.com/pricing
- Supabase docs allow and document `pgvector` under the `extensions` schema on hosted projects: https://supabase.com/docs/guides/database/extensions/pgvector and https://supabase.com/docs/guides/database/extensions
- This local database has pgvector `0.8.2` installed in schema `public`; hosted projects may expose it under `extensions`, so migrations follow the verified local namespace. Local `pg_cron` and `pg_net` extensions are not installed.
- OpenAI embeddings endpoint: `POST https://api.openai.com/v1/embeddings`; bearer authentication; `input`, `model`, `dimensions`, and `encoding_format` request fields. Each request supports up to 2048 inputs and 300,000 summed input tokens; each input is limited to 8192 tokens; `text-embedding-3-small` supports `dimensions`: https://developers.openai.com/api/reference/resources/embeddings and https://developers.openai.com/api/docs/guides/embeddings
- OpenAI rate limits are account/model/project-specific and vary by tier; 429 responses include or may be addressed with `Retry-After`. Retry guidance is exponential backoff with bounded retries: https://developers.openai.com/api/docs/guides/rate-limits
- OpenAI API data terms: as of the verified policy page, API data is not used to train or improve models unless explicitly opted in. Abuse-monitoring logs may retain certain customer content for up to 30 days by default; eligible customers may seek Modified Abuse Monitoring or Zero Data Retention: https://developers.openai.com/api/docs/guides/your-data
- `unpdf` 3.1.0 is MIT licensed and maintained on GitHub. Its installed API exposes `extractText(source, { mergePages: false })` and the serverless PDF.js build; the package records PDF.js 6.5.438, above CVE-fixed 4.2.67: https://github.com/unjs/unpdf and installed `node_modules/unpdf/package.json`
- Extraction passes the typed `disableFontFace: true` document-init option. The installed `unpdf`/PDF.js type declarations expose no `isEvalSupported` option, so no such disabling claim is made.
- `unpdf` does not require a native canvas package for text extraction in the serverless/Node route path. It is not used for OCR or rendering. No Next.js bundling setting is required for text-only extraction.
- Alternative: `pdf-parse` is a smaller text-only package but has a less uniform serverless/runtime story and should be compared before replacing `unpdf`; `pdfjs-dist` directly is more explicit but requires bundling/font and runtime configuration.
- Next.js 16 Route Handler `params` is a promise: `{ params: Promise<{ id: string }> }`. `runtime = 'nodejs'`, `maxDuration`, and `dynamic = 'force-dynamic'` are supported named route exports; source: installed `node_modules/next/dist/docs/01-app/03-api-reference/`.

## Pipeline

```text
PDF upload -> finalize -> queued processing job -> extract/clean/chunk -> embed batch -> ready
                                      |                              |
                                      +-- lease expiry/failure ------+-> failed
```

## State machines

```text
document: pending -> processing -> ready
                         \-> failed
processing_job: queued -> running -> succeeded
                   \-> failed
running -> yield -> queued (no attempt consumed)
```

The `/api/documents/[id]/process` route owns one time slice and is pumped by the materials page until completion or failure.

## Lease model

Each running claim sets a lease. Normal yields return the job to `queued` without incrementing `attempts`. Lease expiry increments `attempts`; claims after `max_attempts` fail the document with `PROCESSING_TIMEOUT` and remove chunks.

Client-driven processing was selected because the verified Vercel Hobby limit is 300 seconds and the route uses a 40-second slice, but no Redis or hosted queue is allowed in this phase.

## Limits

| Limit | Default |
|---|---:|
| Pages | 300 |
| Extracted characters | 1,500,000 |
| Chunks per document | 1,500 |
| Embedded chunks per user/day | 3,000 |
| Slice budget | 40 seconds |
| Lease | 90 seconds |
| Embedding batch | 32 inputs |

## Failure codes

| Code | Safe message | Retryable |
|---|---|---|
| PDF_CORRUPT | This PDF appears damaged and could not be opened. | No |
| PDF_ENCRYPTED | This PDF is password protected. | No |
| NO_TEXT_LAYER | This PDF contains no readable text. Add an OCR text layer and retry. | No |
| TOO_MANY_PAGES | This PDF has too many pages for processing. | No |
| TOO_MUCH_TEXT | This PDF contains too much text for processing. | No |
| TOO_MANY_CHUNKS | This PDF creates too many study sections. | No |
| STORAGE_READ_FAILED | The uploaded PDF could not be read. Please retry. | Yes |
| EMBEDDING_FAILED | Study indexing is temporarily unavailable. Please retry. | Yes |
| EMBEDDING_RATE_LIMITED | Study indexing is busy. Please retry shortly. | Yes |
| EMBEDDING_DIMENSION_MISMATCH | Study indexing could not use the generated vectors. | No |
| DAILY_LIMIT_REACHED | Today's study indexing limit was reached. Please retry later. | Yes |
| PROCESSING_TIMEOUT | Processing timed out. Please retry. | Yes |
| PROCESSING_UNAVAILABLE | Study processing is temporarily unavailable. Please retry. | Yes |
| UNKNOWN | This PDF could not be processed. | No |

## Security boundary

The Route Handler proves ownership by loading the document through the user-scoped Supabase client and RLS. Storage download also uses that client. The service-role client is used only for privileged chunks/jobs/RPC writes in `src/features/document-processing/server/admin.ts`.

No document text or filename is logged. Logs contain IDs, counts, stage, duration, and error codes only.

## Data sent to the provider

The provider receives chunk text, the configured model name, and `dimensions: 768`. The OpenAI API contract does not use the data to train or improve models under the verified terms unless explicitly opted in. Abuse-monitoring retention and eligibility for zero retention remain policy-dependent.

## Benchmark and sizing

Measured on 2026-12-18 with a 300-page generated text PDF:

| Measurement | Result |
|---|---:|
| Machine | Windows 10.0.22000 x64, Intel Core i7-8650U @ 1.90 GHz, 8 logical CPUs, 16,765,792,256 bytes RAM |
| Runtime | Node.js v24.18.1 |
| Extract + clean + chunk | 1.4000762 seconds |
| Chunks | 28 |
| Text bytes | 32,202 |
| Vector bytes | 86,240 |
| Text + vector bytes | 118,442 |
| Text bytes per page | 107.34 |
| Vector bytes per page | 287.4666666667 |
| Text + vector bytes per page | 394.8066666667 |
| Supabase Free database limit | 524,288,000 bytes |
| Material pages that fit | 1,327,961 |

The measured 300-page run is 9.52x below the 13.3333333333-second safe budget (`40 / 3`). `MAX_PAGES_PER_DOCUMENT` remains 300 because the computed 3x-safety page cap is 300. The 3x safety margin is applied to the 40-second slice budget, not to the benchmark's measured 1.4000762 seconds.

The 768-dimensional vector was measured with `pg_column_size` as 3,080 bytes per chunk, including the pgvector varlena header. The benchmark's 28 chunks therefore store 86,240 vector bytes. Text and vector bytes are the storage inputs; table/index overhead is not included in the page-fit calculation.

PDF extraction is a single `extractText` call and cannot be interrupted mid-call. The mitigation is the 300-page cap plus the 3x safety margin; a pathological PDF can still exceed the slice budget, so future changes must re-run this benchmark before raising the cap.

## Known gaps

- PDF extraction can be interrupted only between batches, not mid-call.
- Multi-column reading order is best-effort and may be incorrect.
- Closing the browser tab pauses client-driven processing.
- Hosted `pg_cron`/`pg_net` availability must be confirmed in the hosted project before a sweeper is introduced.
- OCR, DOCX, and pasted text remain out of scope.

## Upgrade paths

A later sweeper can use `pg_cron` plus `pg_net` to call a secret-protected worker endpoint. Replace client pumping with a real queue only after cost and concurrency requirements justify it. Re-chunking requires a `CHUNKER_VERSION` change and re-embedding with the new model/dimension migration.
