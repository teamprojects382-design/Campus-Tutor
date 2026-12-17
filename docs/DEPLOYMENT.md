# Deployment notes

Open questions only:

- Which hosting platform will be used for the first production deployment?
- Which Supabase project will be linked for staging and production?
- Which AI provider and model are approved for the first live rollout?
- What are the required environment values for the target deployment environment?

## Document processing environment

Set `AI_PROVIDER=openai` and `AI_API_KEY` in production. `EMBEDDING_MODEL` remains `text-embedding-3-small` and 768 dimensions are enforced by migration and code constants, not environment variables.

The processing Route Handler exports `runtime = 'nodejs'`, `dynamic = 'force-dynamic'`, and `maxDuration = 60` to remain below the verified Vercel Hobby 300-second maximum. Configure limits with `MAX_PAGES_PER_DOCUMENT`, `MAX_EXTRACTED_CHARS`, `MAX_CHUNKS_PER_DOCUMENT`, `MAX_EMBEDDED_CHUNKS_PER_USER_PER_DAY`, `PROCESSING_SLICE_BUDGET_SECONDS`, `PROCESSING_LEASE_SECONDS`, and `EMBEDDING_BATCH_SIZE`.

`AI_PROVIDER=fake` is permitted in development/tests only. `SUPABASE_SERVICE_ROLE_KEY` must remain server-only.
