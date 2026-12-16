-- Resolve identity in one request. Both helpers run under the caller's RLS.
create function public.crm_current_staff() returns setof public.crm_staff
language sql stable security invoker set search_path = '' as $$
  select * from public.crm_staff where id=public.crm_current_staff_id()
$$;
create function public.crm_find_submission(submission uuid) returns uuid
language sql stable security invoker set search_path = '' as $$
  select id from public.crm_events
    where created_by=public.crm_current_staff_id() and request_id=submission
$$;
revoke all on function public.crm_current_staff(), public.crm_find_submission(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.crm_current_staff(), public.crm_find_submission(uuid) to authenticated;

-- A transaction may have started before another editor acquired the event lock.
-- Record when the serialized change was actually applied.
alter table public.crm_event_history alter column occurred_at set default clock_timestamp();

-- Missing membership resolves to a null actor. A valid caller choosing an
-- unavailable owner/assignee needs to correct the assignment, not sign in again.
create or replace function crm_private.require_active(staff uuid) returns uuid
language plpgsql set search_path = '' as $$
begin
  if staff is null then raise exception 'No active staff' using errcode='42501'; end if;
  perform 1 from public.crm_staff where id=staff and active for share;
  if not found then raise exception 'Inactive or missing assignment' using errcode='CR004'; end if;
  return staff;
end $$;
revoke all on function crm_private.require_active(uuid) from public, anon, authenticated, service_role;
