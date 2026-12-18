-- Let staff delete a visit logged by mistake. The row is kept, marked deleted,
-- so its permanent number is never reused and history still resolves. A plan
-- the visit completed stays completed.
alter table public.crm_visits
  add column deleted_at timestamptz,
  add column deleted_by uuid references public.crm_staff,
  add column delete_request_id uuid,
  add constraint crm_visit_deletion check (
    (deleted_at is null) = (deleted_by is null) and (deleted_at is null) = (delete_request_id is null));

create function crm_private.delete_visit(command jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  target uuid := (command->>'event_id')::uuid;
  submission uuid := (command->>'request_id')::uuid;
  selected uuid := (command->>'visit_id')::uuid;
  inquiry public.crm_events;
  entry public.crm_visits;
begin
  if jsonb_typeof(command) is distinct from 'object'
    or command - array['event_id','request_id','visit_id'] <> '{}'
    or target is null or submission is null or selected is null
  then raise exception 'Invalid delete' using errcode='22023'; end if;
  select * into inquiry from public.crm_events where id=target for no key update;
  if not found then raise exception 'Missing event' using errcode='CR003'; end if;
  select * into entry from public.crm_visits where id=selected and event_id=target for update;
  if not found then raise exception 'Missing visit' using errcode='CR003'; end if;
  if entry.deleted_at is not null then
    -- A lost response can be recovered only by the same request.
    if entry.deleted_by=actor and entry.delete_request_id=submission then
      return jsonb_build_object('visit_id',entry.id,'replayed',true);
    end if;
    raise exception 'Visit already deleted' using errcode='CR003';
  end if;
  update public.crm_visits set deleted_at=clock_timestamp(),deleted_by=actor,delete_request_id=submission
    where id=entry.id returning * into entry;
  update public.crm_events set revision=revision+1,updated_by=actor,updated_at=clock_timestamp()
    where id=target returning * into inquiry;
  insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
    values(target,actor,'visit_deleted',jsonb_build_object('visit_id',entry.id,'number',entry.number,
      'visited_at',entry.visited_at,'revision',inquiry.revision));
  return jsonb_build_object('visit_id',entry.id,'replayed',false);
end $$;
revoke all on function crm_private.delete_visit(jsonb) from public, anon, authenticated, service_role;
