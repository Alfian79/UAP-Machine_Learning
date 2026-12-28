-- Create per-user profile avatar bucket and row-level storage policies.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('equitylens-avatars','equitylens-avatars',true,2097152,array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public=true,file_size_limit=2097152,allowed_mime_types=array['image/jpeg','image/png','image/webp'];

drop policy if exists "equitylens_avatar_select_own" on storage.objects;
drop policy if exists "equitylens_avatar_insert_own" on storage.objects;
drop policy if exists "equitylens_avatar_update_own" on storage.objects;
drop policy if exists "equitylens_avatar_delete_own" on storage.objects;

create policy "equitylens_avatar_select_own" on storage.objects for select to authenticated
using (bucket_id='equitylens-avatars' and (storage.foldername(name))[1]=(select auth.uid())::text);
create policy "equitylens_avatar_insert_own" on storage.objects for insert to authenticated
with check (bucket_id='equitylens-avatars' and (storage.foldername(name))[1]=(select auth.uid())::text);
create policy "equitylens_avatar_update_own" on storage.objects for update to authenticated
using (bucket_id='equitylens-avatars' and (storage.foldername(name))[1]=(select auth.uid())::text)
with check (bucket_id='equitylens-avatars' and (storage.foldername(name))[1]=(select auth.uid())::text);
create policy "equitylens_avatar_delete_own" on storage.objects for delete to authenticated
using (bucket_id='equitylens-avatars' and (storage.foldername(name))[1]=(select auth.uid())::text);
