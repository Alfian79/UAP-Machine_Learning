-- Workspace dataset security, bucket MIME support, and Google profile photo sync.
drop policy if exists "workspace_datasets_update_editor" on public.workspace_datasets;
create policy "workspace_datasets_update_editor"
on public.workspace_datasets
for update to authenticated
using (private.can_edit_workspace(workspace_id))
with check (private.can_edit_workspace(workspace_id));

update storage.buckets
set allowed_mime_types = array[
  'text/csv',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/json'
]
where id = 'equitylens-workspaces';

create or replace function private.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_avatar text;
begin
  v_name := coalesce(
    nullif(new.raw_user_meta_data ->> 'full_name', ''),
    nullif(new.raw_user_meta_data ->> 'name', ''),
    split_part(coalesce(new.email, 'pengguna'), '@', 1),
    'Pengguna EquityLens'
  );
  v_avatar := coalesce(
    nullif(new.raw_user_meta_data ->> 'avatar_url', ''),
    nullif(new.raw_user_meta_data ->> 'picture', '')
  );
  insert into public.profiles(id, display_name, avatar_url)
  values (new.id, v_name, v_avatar)
  on conflict (id) do update
    set display_name = excluded.display_name,
        avatar_url = coalesce(public.profiles.avatar_url, excluded.avatar_url),
        updated_at = now();
  insert into public.workspaces(owner_id, name)
  values (new.id, 'Workspace Utama');
  return new;
end;
$$;

update public.profiles p
set avatar_url = coalesce(nullif(u.raw_user_meta_data ->> 'avatar_url', ''), nullif(u.raw_user_meta_data ->> 'picture', '')),
    updated_at = now()
from auth.users u
where p.id = u.id
  and p.avatar_url is null
  and coalesce(nullif(u.raw_user_meta_data ->> 'avatar_url', ''), nullif(u.raw_user_meta_data ->> 'picture', '')) is not null;
