-- A note correction does not change who arranged the current time.
-- The event history still credits the editor.
create function crm_private.keep_appointment_scheduler() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.scheduled_by := old.scheduled_by;
  return new;
end $$;
revoke all on function crm_private.keep_appointment_scheduler() from public, anon, authenticated, service_role;
create trigger crm_keep_appointment_scheduler before update of scheduled_by on public.crm_visit_appointments
  for each row when (old.scheduled_at = new.scheduled_at)
  execute function crm_private.keep_appointment_scheduler();
