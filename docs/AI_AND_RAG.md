# AI and RAG

AI provider implementations live in `src/features/ai/providers/`.

Phase 4 supports embeddings only. `AIProvider.embed` is the only required generation method. Text and structured generation methods will be added in Phase 6.

The embedding provider is OpenAI `text-embedding-3-small` with 768 dimensions. Changing the dimension or model requires a migration and re-embedding all chunks. The fake provider is available only outside production.

Provider data sent: chunk text and model/dimension parameters. No input text is included in logs or safe error messages.
