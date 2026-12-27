-- EquityLens multi-user foundation
-- Apply in Supabase SQL Editor or through Supabase CLI migrations.
-- All user-owned records are protected by RLS. Storage objects use workspace-scoped paths.

create schema if not exists private;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Pengguna EquityLens',
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null default 'Workspace Utama',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'owner' check (role in ('owner','admin','editor','viewer')),
  joined_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create table if not exists public.workspace_datasets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  uploaded_by uuid not null references auth.users(id),
  dataset_name text not null,
  des_period_label text,
  stock_object_path text not null,
  des_object_path text,
  is_active boolean not null default false,
  row_count bigint not null default 0 check (row_count >= 0),
  ticker_count integer not null default 0 check (ticker_count >= 0),
  latest_data_date date,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create unique index if not exists uq_workspace_active_dataset
  on public.workspace_datasets(workspace_id) where is_active = true;
create index if not exists idx_workspace_members_user on public.workspace_members(user_id);
create index if not exists idx_workspace_datasets_workspace on public.workspace_datasets(workspace_id, created_at desc);

-- SECURITY DEFINER helpers live in a non-exposed schema and use a fixed search_path.
create or replace function private.is_workspace_member(p_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.workspaces w
    where w.id = p_workspace_id and w.owner_id = (select auth.uid())
  ) or exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = p_workspace_id and wm.user_id = (select auth.uid())
  );
$$;

create or replace function private.is_workspace_owner(p_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.workspaces w
    where w.id = p_workspace_id and w.owner_id = (select auth.uid())
  );
$$;

create or replace function private.can_edit_workspace(p_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_workspace_owner(p_workspace_id)
    or exists (
      select 1 from public.workspace_members wm
      where wm.workspace_id = p_workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role in ('admin','editor')
    );
$$;

create or replace function private.add_workspace_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.workspace_members(workspace_id, user_id, role)
  values (new.id, new.owner_id, 'owner')
  on conflict (workspace_id, user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists trg_add_workspace_owner on public.workspaces;
create trigger trg_add_workspace_owner
after insert on public.workspaces
for each row execute function private.add_workspace_owner();

create or replace function private.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  v_name := coalesce(
    nullif(new.raw_user_meta_data ->> 'full_name', ''),
    nullif(new.raw_user_meta_data ->> 'name', ''),
    split_part(coalesce(new.email, 'pengguna'), '@', 1),
    'Pengguna EquityLens'
  );

  insert into public.profiles(id, display_name, avatar_url)
  values (new.id, v_name, new.raw_user_meta_data ->> 'avatar_url')
  on conflict (id) do nothing;

  insert into public.workspaces(owner_id, name)
  values (new.id, 'Workspace Utama');

  return new;
end;
$$;

drop trigger if exists on_auth_user_created_equitylens on auth.users;
create trigger on_auth_user_created_equitylens
after insert on auth.users
for each row execute function private.handle_new_auth_user();

alter table public.profiles enable row level security;
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.workspace_datasets enable row level security;

revoke all on public.profiles, public.workspaces, public.workspace_members, public.workspace_datasets from anon, authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select, insert, update, delete on public.workspaces to authenticated;
grant select, insert, update, delete on public.workspace_members to authenticated;
grant select, insert, update, delete on public.workspace_datasets to authenticated;

grant usage on schema private to authenticated;
revoke all on function private.is_workspace_member(uuid) from public, anon;
revoke all on function private.is_workspace_owner(uuid) from public, anon;
revoke all on function private.can_edit_workspace(uuid) from public, anon;
revoke all on function private.add_workspace_owner() from public, anon, authenticated;
revoke all on function private.handle_new_auth_user() from public, anon, authenticated;
grant execute on function private.is_workspace_member(uuid) to authenticated;
grant execute on function private.is_workspace_owner(uuid) to authenticated;
grant execute on function private.can_edit_workspace(uuid) to authenticated;

create policy "profiles_select_self" on public.profiles
for select to authenticated using (id = (select auth.uid()));
create policy "profiles_insert_self" on public.profiles
for insert to authenticated with check (id = (select auth.uid()));
create policy "profiles_update_self" on public.profiles
for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy "workspaces_select_member" on public.workspaces
for select to authenticated using (private.is_workspace_member(id));
create policy "workspaces_insert_owner" on public.workspaces
for insert to authenticated with check (owner_id = (select auth.uid()));
create policy "workspaces_update_owner" on public.workspaces
for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "workspaces_delete_owner" on public.workspaces
for delete to authenticated using (owner_id = (select auth.uid()));

create policy "workspace_members_select_member" on public.workspace_members
for select to authenticated using (private.is_workspace_member(workspace_id));
create policy "workspace_members_insert_owner" on public.workspace_members
for insert to authenticated with check (private.is_workspace_owner(workspace_id));
create policy "workspace_members_update_owner" on public.workspace_members
for update to authenticated using (private.is_workspace_owner(workspace_id)) with check (private.is_workspace_owner(workspace_id));
create policy "workspace_members_delete_owner" on public.workspace_members
for delete to authenticated using (private.is_workspace_owner(workspace_id));

create policy "workspace_datasets_select_member" on public.workspace_datasets
for select to authenticated using (private.is_workspace_member(workspace_id));
create policy "workspace_datasets_insert_editor" on public.workspace_datasets
for insert to authenticated with check (
  uploaded_by = (select auth.uid()) and private.can_edit_workspace(workspace_id)
);
create policy "workspace_datasets_update_editor" on public.workspace_datasets
for update to authenticated using (private.can_edit_workspace(workspace_id))
with check (private.can_edit_workspace(workspace_id));
create policy "workspace_datasets_delete_editor" on public.workspace_datasets
for delete to authenticated using (private.can_edit_workspace(workspace_id));

comment on table public.profiles is 'EquityLens user profile; one row per Supabase Auth user.';
comment on table public.workspaces is 'A private or shared data workspace owned by a user.';
comment on table public.workspace_members is 'Workspace membership and permission role.';
comment on table public.workspace_datasets is 'Dataset versions and active dataset pointer per workspace; file bytes live in private Storage.';
