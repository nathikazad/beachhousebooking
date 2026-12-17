-- Guard the backfill in 200000 for direct SQL imports with an Other
-- note of only tabs/newlines. Leave note and every historical row intact.
-- The temporary trigger is removed in 200100. Previously upgraded databases
-- have already passed the nonblank check and need no backfill.
create function crm_private.guard_blank_legacy_task() returns trigger
language plpgsql set search_path = '' as $$
begin
  if to_jsonb(new) ? 'task' and (to_jsonb(new)->>'task') !~ '[^[:space:]]' then
    new.task := 'Other';
  end if;
  return new;
end $$;
revoke all on function crm_private.guard_blank_legacy_task() from public,anon,authenticated,service_role;
create trigger crm_blank_legacy_task before update on public.crm_follow_ups
  for each row when (old.action='other' and old.note !~ '[^[:space:]]')
  execute function crm_private.guard_blank_legacy_task();
