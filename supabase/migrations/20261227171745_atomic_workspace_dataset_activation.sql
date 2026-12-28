-- Atomically switch the active dataset for one authenticated workspace.
create or replace function public.activate_workspace_dataset(
  p_workspace_id uuid, p_dataset_id uuid, p_uploaded_by uuid, p_dataset_name text,
  p_des_period_label text, p_stock_object_path text, p_des_object_path text,
  p_row_count bigint, p_ticker_count integer, p_latest_data_date date, p_metadata jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if (select auth.uid()) is null
     or (select auth.uid()) <> p_uploaded_by
     or not private.can_edit_workspace(p_workspace_id) then
    raise exception 'Tidak memiliki izin untuk mengaktifkan dataset pada workspace ini.'
      using errcode = '42501';
  end if;
  update public.workspace_datasets
  set is_active = false
  where workspace_id = p_workspace_id and is_active = true;
  insert into public.workspace_datasets(
    id, workspace_id, uploaded_by, dataset_name, des_period_label,
    stock_object_path, des_object_path, is_active, row_count,
    ticker_count, latest_data_date, metadata
  ) values (
    p_dataset_id, p_workspace_id, p_uploaded_by, p_dataset_name, p_des_period_label,
    p_stock_object_path, p_des_object_path, true, p_row_count,
    p_ticker_count, p_latest_data_date, coalesce(p_metadata, '{}'::jsonb)
  );
  return p_dataset_id;
end;
$$;
revoke all on function public.activate_workspace_dataset(uuid,uuid,uuid,text,text,text,text,bigint,integer,date,jsonb) from public, anon;
grant execute on function public.activate_workspace_dataset(uuid,uuid,uuid,text,text,text,text,bigint,integer,date,jsonb) to authenticated;
