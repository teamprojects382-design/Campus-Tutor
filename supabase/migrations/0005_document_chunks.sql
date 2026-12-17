alter table public.documents
  add constraint documents_id_space_user_key
  unique (id, study_space_id, user_id);

alter table public.documents
  add constraint documents_id_user_key
  unique (id, user_id);

alter table public.documents
  add column page_count integer,
  add column chunk_count integer,
  add column processed_at timestamptz,
  add column processing_error_code text,
  add column chunker_version text,
  add column embedding_model text,
  add constraint documents_page_count_check check (page_count is null or page_count >= 0),
  add constraint documents_chunk_count_check check (chunk_count is null or chunk_count >= 0),
  add constraint documents_processing_error_code_check
    check (processing_error_code is null or processing_error_code ~ '^[A-Z_]{3,40}$');

create table public.document_chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null,
  study_space_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  chunk_index integer not null check (chunk_index >= 0),
  content text not null check (char_length(content) between 1 and 8000),
  content_hash text not null check (content_hash ~ '^[a-f0-9]{64}$'),
  page_number integer check (page_number is null or page_number >= 1),
  section text check (section is null or char_length(section) <= 200),
  token_estimate integer,
  metadata jsonb not null default '{}'::jsonb,
  embedding public.vector(768),
  embedding_model text,
  created_at timestamptz not null default now(),
  constraint document_chunks_document_chunk_key unique (document_id, chunk_index),
  constraint document_chunks_document_scope_fk
    foreign key (document_id, study_space_id, user_id)
    references public.documents (id, study_space_id, user_id)
    on delete cascade
);

create index idx_document_chunks_study_space on public.document_chunks (study_space_id);
create index idx_document_chunks_document on public.document_chunks (document_id);
create index idx_document_chunks_document_embedding_null
  on public.document_chunks (document_id)
  where embedding is null;

comment on table public.document_chunks is
  'Retrieval is always filtered by study space; exact scan is fine for the small per-space dataset. Revisit vector/ANN indexes in Phase 5 with measured latency.';

alter table public.document_chunks enable row level security;

revoke all on public.document_chunks from anon;
revoke all on public.document_chunks from authenticated;

grant select on public.document_chunks to authenticated;

create policy "document_chunks_select_own"
on public.document_chunks
for select to authenticated
using (user_id = (select auth.uid()));
