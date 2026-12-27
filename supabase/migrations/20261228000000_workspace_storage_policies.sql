-- Bucket privat untuk dataset tiap workspace. File hanya bisa diakses anggota workspace.
insert into storage.buckets (id, name, public)
values ('equitylens-workspaces', 'equitylens-workspaces', false)
on conflict (id) do update set public = false;

drop policy if exists "equitylens_workspace_files_select" on storage.objects;
drop policy if exists "equitylens_workspace_files_insert" on storage.objects;
drop policy if exists "equitylens_workspace_files_delete" on storage.objects;

-- Folder pertama pada path adalah ID workspace.
create policy "equitylens_workspace_files_select" on storage.objects for select to authenticated
using (bucket_id = 'equitylens-workspaces' and exists (
  select 1 from public.workspaces w
  where w.id::text = (storage.foldername(name))[1] and private.is_workspace_member(w.id)));

create policy "equitylens_workspace_files_insert" on storage.objects for insert to authenticated
with check (bucket_id = 'equitylens-workspaces' and exists (
  select 1 from public.workspaces w
  where w.id::text = (storage.foldername(name))[1] and private.can_edit_workspace(w.id)));

create policy "equitylens_workspace_files_delete" on storage.objects for delete to authenticated
using (bucket_id = 'equitylens-workspaces' and exists (
  select 1 from public.workspaces w
  where w.id::text = (storage.foldername(name))[1] and private.can_edit_workspace(w.id)));
