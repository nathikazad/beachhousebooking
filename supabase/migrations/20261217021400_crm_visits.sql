-- Only actual visits belong here. Plans and follow-up reminders are separate work.
create table public.crm_visits (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.crm_events,
  number integer not null check (number > 0),
  visited_at timestamptz not null check (isfinite(visited_at)),
  note text,
  recorded_by uuid not null references public.crm_staff,
  recorded_at timestamptz not null default clock_timestamp(),
  request_id uuid not null,
  kind text not null check (kind in ('visit_logged','visit_completed')),
  check (visited_at <= recorded_at),
  unique(event_id, number),
  unique(recorded_by, request_id)
);

alter table public.crm_visits enable row level security;
revoke all on public.crm_visits from public, anon, authenticated, service_role;
grant select on public.crm_visits to authenticated;
create policy crm_staff_read on public.crm_visits for select to authenticated
  using ((select public.crm_current_staff_id()) is not null);

create unique index crm_visit_activity on public.crm_event_history ((details->>'visit_id'))
  where kind in ('visit_logged','visit_completed');

-- Appointment completion can call this inside its own transaction. Only the
-- server chooses the activity kind. The browser log command uses the default.
create function crm_private.record_visit(
  target uuid, submission uuid, visited timestamptz, notes text,
  activity text default 'visit_logged'
) returns jsonb language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  entry public.crm_visits;
  replayed boolean;
begin
  perform 1 from public.crm_events where id=target for no key update;
  if not found then raise exception 'Missing event' using errcode='CR003'; end if;

  -- Numbers are permanent, even when someone later logs an older visit.
  insert into public.crm_visits(event_id,number,visited_at,note,recorded_by,request_id,kind)
    select target,coalesce(max(number),0)+1,visited,notes,actor,submission,activity
    from public.crm_visits where event_id=target
    on conflict (recorded_by,request_id) do nothing returning * into entry;
  replayed := not found;
  if replayed then
    select * into strict entry from public.crm_visits where recorded_by=actor and request_id=submission;
    if (entry.event_id,entry.visited_at,entry.note,entry.kind)
        is distinct from (target,visited,notes,activity) then
      raise exception 'Submission changed' using errcode='CR002';
    end if;
  else
    update public.crm_events set revision=revision+1,updated_by=actor,updated_at=entry.recorded_at
      where id=target;
    insert into public.crm_event_history(event_id,actor_staff_id,kind,occurred_at,details)
      values(target,actor,activity,entry.recorded_at,jsonb_build_object(
        'visit_id',entry.id,'number',entry.number,'visited_at',entry.visited_at,'note',entry.note));
  end if;
  return jsonb_build_object('visit_id',entry.id,'number',entry.number,'replayed',replayed);
end $$;
revoke all on function crm_private.record_visit(uuid,uuid,timestamptz,text,text)
  from public, anon, authenticated, service_role;
