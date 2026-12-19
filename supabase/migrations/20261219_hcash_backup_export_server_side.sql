-- Build + validate the backup inside Postgres, so the Edge Function never has to
-- parse or re-send the (now ~10 MB) document. Only the service role may call it.
create or replace function public.hcash_backup_export(p_job uuid)
returns jsonb language plpgsql security definer set search_path='' set statement_timeout='120s' as $$
declare d jsonb; v jsonb;
begin
  d:=public.hcash_backup_snapshot();
  v:=public.hcash_check_backup(d);
  if coalesce((v->>'valid')::boolean,false) is not true then raise exception 'BACKUP_INVALID' using errcode='22023'; end if;
  update public.hcash_backups set row_counts=v->'reconstructed_rows' where id=p_job;
  return d;
end $$;
revoke all on function public.hcash_backup_export(uuid) from public, anon, authenticated;
grant execute on function public.hcash_backup_export(uuid) to service_role;
alter function public.hcash_check_backup(jsonb) set statement_timeout='120s';
