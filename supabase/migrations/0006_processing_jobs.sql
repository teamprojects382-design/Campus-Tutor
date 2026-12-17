create table public.processing_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  document_id uuid,
  job_type text not null check (job_type in ('process_document')),
  status text not null default 'queued' check (status in ('queued','running','succeeded','failed')),
  stage text check (stage in ('extract','embed')),
  attempts integer not null default 0,
  max_attempts integer not null default 3,
  run_after timestamptz not null default now(),
  locked_until timestamptz,
  lock_token uuid,
  progress jsonb not null default '{}'::jsonb,
  error_code text,
  error_message text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint processing_jobs_document_user_fk
    foreign key (document_id, user_id)
    references public.documents (id, user_id)
    on delete cascade
);

create unique index idx_processing_jobs_one_active
  on public.processing_jobs (document_id)
  where status in ('queued','running');

create index idx_processing_jobs_claim
  on public.processing_jobs (status, run_after, locked_until);

create trigger trg_processing_jobs_set_updated_at
before update on public.processing_jobs
for each row
execute function public.set_updated_at();

alter table public.processing_jobs enable row level security;
revoke all on public.processing_jobs from anon;
revoke all on public.processing_jobs from authenticated;

grant select (
  id, user_id, document_id, job_type, status, stage, attempts,
  progress, error_code, started_at, completed_at, created_at, updated_at
) on public.processing_jobs to authenticated;

create policy "processing_jobs_select_own"
on public.processing_jobs
for select to authenticated
using (user_id = (select auth.uid()));

create table public.usage_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  event_name text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index idx_usage_events_user_event_created
  on public.usage_events (user_id, event_name, created_at desc);

alter table public.usage_events enable row level security;
revoke all on public.usage_events from anon;
revoke all on public.usage_events from authenticated;

create or replace function public.claim_processing_job(p_document_id uuid, p_lease_seconds integer)
returns public.processing_jobs
language plpgsql
security definer
set search_path = ''
as $$
declare
  _job public.processing_jobs%rowtype;
begin
  if p_lease_seconds is null or p_lease_seconds <= 0 then
    raise exception 'Invalid lease duration';
  end if;

  select j.* into _job
  from public.processing_jobs j
  where j.document_id = p_document_id
    and (
      (j.status = 'queued' and j.run_after <= now())
      or (j.status = 'running' and j.locked_until is not null and j.locked_until < now())
    )
  order by j.created_at
  for update skip locked
  limit 1;

  if not found then
    return null;
  end if;

  if _job.status = 'running' then
    _job.attempts := _job.attempts + 1;
    if _job.attempts > _job.max_attempts then
      update public.processing_jobs j
      set status = 'failed', attempts = _job.attempts,
          error_code = 'PROCESSING_TIMEOUT',
          error_message = 'Processing timed out. Please retry.',
          completed_at = now(), lock_token = null, locked_until = null
      where j.id = _job.id;

      update public.documents d
      set processing_status = 'failed',
          processing_error_code = 'PROCESSING_TIMEOUT',
          processing_error = 'Processing timed out. Please retry.',
          updated_at = now()
      where d.id = p_document_id;

      delete from public.document_chunks c where c.document_id = p_document_id;
      return null;
    end if;
  end if;

  update public.processing_jobs j
  set status = 'running', attempts = _job.attempts,
      lock_token = gen_random_uuid(),
      locked_until = now() + make_interval(secs => p_lease_seconds),
      started_at = coalesce(j.started_at, now()),
      run_after = now(), error_code = null, error_message = null
  where j.id = _job.id
  returning j.* into _job;

  update public.documents d
  set processing_status = 'processing', updated_at = now()
  where d.id = p_document_id;

  return _job;
end;
$$;
revoke execute on function public.claim_processing_job(uuid, integer) from public, anon, authenticated;
grant execute on function public.claim_processing_job(uuid, integer) to service_role;

create or replace function public.set_chunk_embeddings(p_job_id uuid, p_lock_token uuid, p_items jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  _job public.processing_jobs%rowtype;
  _item jsonb;
  _chunk_id uuid;
  _embedding text;
  _updated integer := 0;
  _vector public.vector;
begin
  select j.* into _job
  from public.processing_jobs j
  where j.id = p_job_id
    and j.status = 'running'
    and j.lock_token = p_lock_token
    and j.locked_until > now();

  if not found then
    raise exception 'Invalid or expired processing lease';
  end if;

  for _item in select value from jsonb_array_elements(p_items)
  loop
    _chunk_id := (_item ->> 'chunk_id')::uuid;
    _embedding := _item ->> 'embedding';
    if _chunk_id is null or _embedding is null then
      raise exception 'Invalid embedding item';
    end if;

    _vector := _embedding::public.vector;
    update public.document_chunks c
    set embedding = _vector,
        embedding_model = (_item ->> 'embedding_model')
    where c.id = _chunk_id
      and c.document_id = _job.document_id
      and c.embedding is null;
    if found then
      _updated := _updated + 1;
    end if;
  end loop;

  update public.processing_jobs j
  set locked_until = now() + make_interval(secs => 90)
  where j.id = p_job_id;

  return _updated;
end;
$$;
revoke execute on function public.set_chunk_embeddings(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.set_chunk_embeddings(uuid, uuid, jsonb) to service_role;

create or replace function public.yield_processing_job(p_job_id uuid, p_lock_token uuid, p_stage text, p_progress jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  _job public.processing_jobs%rowtype;
begin
  select j.* into _job
  from public.processing_jobs j
  where j.id = p_job_id and j.status = 'running' and j.lock_token = p_lock_token;
  if not found then raise exception 'Invalid processing lease'; end if;
  if p_stage not in ('extract','embed') then raise exception 'Invalid processing stage'; end if;

  update public.processing_jobs j
  set status = 'queued', stage = p_stage, progress = p_progress,
      run_after = now(), locked_until = null, lock_token = null
  where j.id = p_job_id;
end;
$$;
revoke execute on function public.yield_processing_job(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.yield_processing_job(uuid, uuid, text, jsonb) to service_role;

create or replace function public.complete_processing_job(p_job_id uuid, p_lock_token uuid, p_page_count integer, p_chunk_count integer, p_chunker_version text, p_embedding_model text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  _job public.processing_jobs%rowtype;
  _actual_count integer;
begin
  select j.* into _job
  from public.processing_jobs j
  where j.id = p_job_id and j.status = 'running' and j.lock_token = p_lock_token;
  if not found then raise exception 'Invalid processing lease'; end if;

  select count(*) into _actual_count
  from public.document_chunks c where c.document_id = _job.document_id;

  if _actual_count = 0 then raise exception 'Cannot complete document without chunks'; end if;
  if exists (select 1 from public.document_chunks c where c.document_id = _job.document_id and c.embedding is null) then
    raise exception 'Cannot complete document with unembedded chunks';
  end if;
  if p_chunk_count <> _actual_count then raise exception 'Chunk count mismatch'; end if;

  update public.processing_jobs j
  set status = 'succeeded', progress = jsonb_build_object('pagesTotal', p_page_count, 'chunksTotal', p_chunk_count, 'chunksEmbedded', p_chunk_count),
      completed_at = now(), locked_until = null, lock_token = null
  where j.id = p_job_id;

  update public.documents d
  set processing_status = 'ready', page_count = p_page_count,
      chunk_count = p_chunk_count, processed_at = now(),
      processing_error = null, processing_error_code = null,
      chunker_version = p_chunker_version, embedding_model = p_embedding_model,
      updated_at = now()
  where d.id = _job.document_id;
end;
$$;
revoke execute on function public.complete_processing_job(uuid, uuid, integer, integer, text, text) from public, anon, authenticated;
grant execute on function public.complete_processing_job(uuid, uuid, integer, integer, text, text) to service_role;

create or replace function public.fail_processing_job(p_job_id uuid, p_lock_token uuid, p_code text, p_message text, p_retryable boolean, p_retry_delay_seconds integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  _job public.processing_jobs%rowtype;
begin
  select j.* into _job
  from public.processing_jobs j
  where j.id = p_job_id and j.status = 'running' and j.lock_token = p_lock_token;
  if not found then raise exception 'Invalid processing lease'; end if;

  if p_retryable and _job.attempts < _job.max_attempts then
    update public.processing_jobs j
    set status = 'queued', run_after = now() + make_interval(secs => greatest(coalesce(p_retry_delay_seconds, 0), 0)),
        attempts = j.attempts + 1, error_code = p_code,
        locked_until = null, lock_token = null
    where j.id = p_job_id;
  else
    update public.processing_jobs j
    set status = 'failed', error_code = p_code, error_message = p_message,
        completed_at = now(), locked_until = null, lock_token = null
    where j.id = p_job_id;

    update public.documents d
    set processing_status = 'failed', processing_error_code = p_code,
        processing_error = p_message, updated_at = now()
    where d.id = _job.document_id;

    delete from public.document_chunks c where c.document_id = _job.document_id;
  end if;
end;
$$;
revoke execute on function public.fail_processing_job(uuid, uuid, text, text, boolean, integer) from public, anon, authenticated;
grant execute on function public.fail_processing_job(uuid, uuid, text, text, boolean, integer) to service_role;

create or replace function public.embedding_chunks_used_since(p_user_id uuid, p_since timestamptz)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum((e.metadata->>'chunks')::bigint), 0)
  from public.usage_events e
  where e.user_id = p_user_id
    and e.event_name = 'embedding_batch'
    and e.created_at >= p_since;
$$;
revoke execute on function public.embedding_chunks_used_since(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.embedding_chunks_used_since(uuid, timestamptz) to service_role;

create or replace function public.retry_document_processing(p_document_id uuid)
returns public.processing_jobs
language plpgsql
security definer
set search_path = ''
as $$
declare
  _document public.documents%rowtype;
  _job_count integer;
  _job public.processing_jobs%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;

  select d.* into _document
  from public.documents d
  where d.id = p_document_id and d.user_id = auth.uid() and d.processing_status = 'failed';
  if not found then raise exception 'Document processing cannot be retried'; end if;

  select count(*) into _job_count
  from public.processing_jobs j where j.document_id = p_document_id;
  if _job_count >= 5 then raise exception 'Document processing retry limit reached'; end if;

  update public.documents d
  set processing_status = 'pending', processing_error = null,
      processing_error_code = null, updated_at = now()
  where d.id = p_document_id;

  delete from public.document_chunks c where c.document_id = p_document_id;

  insert into public.processing_jobs (user_id, document_id, job_type, status, stage)
  values (auth.uid(), p_document_id, 'process_document', 'queued', null)
  returning * into _job;

  return _job;
end;
$$;
revoke execute on function public.retry_document_processing(uuid) from public, anon;
grant execute on function public.retry_document_processing(uuid) to authenticated;

create or replace function public.finalize_document_upload(p_document_id uuid)
returns public.documents
language plpgsql
security definer
set search_path = ''
as $$
declare
  _document public.documents%rowtype;
  _object_size bigint;
  _object_mime text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;

  select d.* into _document
  from public.documents d
  where d.id = p_document_id
    and d.user_id = auth.uid()
    and d.processing_status = 'uploading'
  for update;

  if not found then raise exception 'Document is not uploadable'; end if;

  select
    case when (o.metadata ->> 'size') ~ '^[0-9]+$'
      then (o.metadata ->> 'size')::bigint else null end,
    o.metadata ->> 'mimetype'
  into _object_size, _object_mime
  from storage.objects o
  where o.bucket_id = 'documents' and o.name = _document.storage_path;

  if _object_size is null or _object_size <= 0 then raise exception 'Uploaded object is missing or empty'; end if;
  if _object_size > 20971520 then raise exception 'Uploaded object exceeds the size limit'; end if;
  if _object_mime is distinct from 'application/pdf' then raise exception 'Uploaded object is not a PDF'; end if;

  update public.documents d
  set file_size = _object_size, processing_status = 'pending'
  where d.id = _document.id
  returning d.* into _document;

  insert into public.processing_jobs (user_id, document_id, job_type, status)
  values (_document.user_id, _document.id, 'process_document', 'queued')
  on conflict do nothing;

  return _document;
end;
$$;
revoke execute on function public.finalize_document_upload(uuid) from public;
revoke execute on function public.finalize_document_upload(uuid) from anon;
grant execute on function public.finalize_document_upload(uuid) to authenticated;
