create or replace temp view upgraded_reminders as
  select to_jsonb(f) - 'task' - 'deleted_at' - 'deleted_by' as body from public.crm_follow_ups f;

do $$
begin
  if exists (select from public.crm_follow_ups where deleted_at is not null or deleted_by is not null
      or task is null or task !~ '[^[:space:]]') or
    (select array_agg(f.task order by f.action) from public.crm_follow_ups f
      join public.crm_event_contacts c on c.id=f.recipient_contact_id
      where not c.is_primary and f.event_id=(select id from examples where scenario='missing'))
    is distinct from array['Call about budget','Other','Send quote · Include DJ','Visit']
  then raise exception 'Incorrect legacy reminder backfill'; end if;
end $$;
