-- File attachments for ideas (private bucket, team only)

alter table public.ideas_updates add column if not exists files jsonb not null default '[]'::jsonb;
alter table public.ideas_updates alter column text set default '';

insert into storage.buckets (id, name, public, file_size_limit)
values ('ideas-files', 'ideas-files', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;

drop policy if exists ideas_files_select on storage.objects;
drop policy if exists ideas_files_insert on storage.objects;
drop policy if exists ideas_files_delete on storage.objects;
create policy ideas_files_select on storage.objects for select to authenticated
  using (bucket_id = 'ideas-files' and public.ideas_is_team());
create policy ideas_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'ideas-files' and public.ideas_is_team());
create policy ideas_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'ideas-files' and public.ideas_is_team());
