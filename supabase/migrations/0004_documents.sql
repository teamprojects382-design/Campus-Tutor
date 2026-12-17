alter table public.study_spaces
  add constraint study_spaces_id_user_id_key unique (id, user_id);

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  study_space_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  original_filename text,
  mime_type text,
  file_size bigint,
  storage_path text,
  source_type text not null,
  source_url text,
  processing_status text not null default 'uploading',
  processing_error text,
  content_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint documents_study_space_fk
    foreign key (study_space_id, user_id)
    references public.study_spaces (id, user_id)
    on delete cascade,
  constraint documents_name_length_chk
    check (char_length(btrim(name)) between 1 and 100),
  constraint documents_original_filename_length_chk
    check (original_filename is null or char_length(original_filename) between 1 and 255),
  -- This 20 MB limit must match MAX_UPLOAD_SIZE_MB and the documents bucket limit.
  constraint documents_file_size_chk
    check (file_size is null or (file_size > 0 and file_size <= 20971520)),
  constraint documents_source_type_chk
    check (source_type in ('upload', 'paste', 'url')),
  constraint documents_processing_status_chk
    check (processing_status in ('uploading', 'pending', 'processing', 'ready', 'failed')),
  constraint documents_upload_mime_chk
    check (source_type <> 'upload' or mime_type = 'application/pdf'),
  constraint documents_upload_storage_path_chk
    check (source_type <> 'upload' or (storage_path is not null and char_length(storage_path) > 0)),
  constraint documents_content_hash_chk
    check (content_hash is null or content_hash ~ '^[a-f0-9]{64}$'),
  constraint documents_processing_error_length_chk
    check (processing_error is null or char_length(processing_error) <= 1000),
  constraint documents_storage_path_key unique (storage_path)
);

create index idx_documents_user_id on public.documents (user_id);
create index idx_documents_study_space_created on public.documents (study_space_id, created_at desc);
create index idx_documents_processing_status on public.documents (processing_status);
create unique index idx_documents_study_space_content_hash
  on public.documents (study_space_id, content_hash)
  where content_hash is not null;

create trigger trg_documents_set_updated_at
before update on public.documents
for each row
execute function public.set_updated_at();

alter table public.documents enable row level security;

revoke all on public.documents from anon;
revoke all on public.documents from authenticated;

grant select on public.documents to authenticated;
grant insert (
  id, study_space_id, user_id, name, original_filename, mime_type,
  file_size, storage_path, source_type, content_hash
) on public.documents to authenticated;
grant update (name) on public.documents to authenticated;
grant delete on public.documents to authenticated;

create policy "documents_select_own"
on public.documents
for select to authenticated
using (user_id = (select auth.uid()));

create policy "documents_insert_uploading_own"
on public.documents
for insert to authenticated
with check (
  user_id = (select auth.uid())
  and processing_status = 'uploading'
  and source_type = 'upload'
);

create policy "documents_update_own_name"
on public.documents
for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

create policy "documents_delete_own"
on public.documents
for delete to authenticated
using (user_id = (select auth.uid()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documents', 'documents', false, 20971520, array['application/pdf']::text[])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "documents_objects_select_own"
  on storage.objects
  for select to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "documents_objects_insert_own_pending_row"
  on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "documents_objects_delete_own"
  on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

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
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  select d.*
    into _document
  from public.documents d
  where d.id = p_document_id
    and d.user_id = auth.uid()
    and d.processing_status = 'uploading'
  for update;

  if not found then
    raise exception 'Document is not uploadable';
  end if;

  select
    case
      when (o.metadata ->> 'size') ~ '^[0-9]+$'
      then (o.metadata ->> 'size')::bigint
      else null
    end,
    o.metadata ->> 'mimetype'
  into _object_size, _object_mime
  from storage.objects o
  where o.bucket_id = 'documents'
    and o.name = _document.storage_path;

  if _object_size is null or _object_size <= 0 then
    raise exception 'Uploaded object is missing or empty';
  end if;

  if _object_size > 20971520 then
    raise exception 'Uploaded object exceeds the size limit';
  end if;

  if _object_mime is distinct from 'application/pdf' then
    raise exception 'Uploaded object is not a PDF';
  end if;

  update public.documents d
  set file_size = _object_size,
      processing_status = 'pending'
  where d.id = _document.id
  returning d.* into _document;

  return _document;
end;
$$;

revoke execute on function public.finalize_document_upload(uuid) from public;
revoke execute on function public.finalize_document_upload(uuid) from anon;
grant execute on function public.finalize_document_upload(uuid) to authenticated;
