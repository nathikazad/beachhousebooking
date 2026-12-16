-- A plan follows the event owner. It is neither a reminder nor a numbered visit.
create table public.crm_visit_appointments (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.crm_events,
  scheduled_at timestamptz not null check (isfinite(scheduled_at)),
  note text,
  scheduled_by uuid not null references public.crm_staff,
  version integer not null default 1 check (version > 0),
  completed_visit_id uuid unique,
  closed_by_event boolean not null default false,
  check (not closed_by_event or completed_visit_id is null)
);
create index crm_open_appointments on public.crm_visit_appointments(event_id,scheduled_at,id)
  where completed_visit_id is null and not closed_by_event;
alter table public.crm_visit_appointments enable row level security;
revoke all on public.crm_visit_appointments from public, anon, authenticated, service_role;
grant select on public.crm_visit_appointments to authenticated;
create policy crm_staff_read on public.crm_visit_appointments for select to authenticated
  using ((select public.crm_current_staff_id()) is not null);

-- Recover a committed response even after the appointment is edited or its time passes.
create table crm_private.appointment_receipts (
  actor_id uuid not null references public.crm_staff,
  request_id uuid not null,
  fingerprint bytea not null,
  appointment_id uuid not null references public.crm_visit_appointments,
  primary key (actor_id,request_id)
);
alter table crm_private.appointment_receipts enable row level security;
revoke all on crm_private.appointment_receipts from public, anon, authenticated, service_role;

create function crm_private.change_appointment(command jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  target uuid := (command->>'event_id')::uuid;
  submission uuid := (command->>'request_id')::uuid;
  operation text := command->>'operation';
  digest bytea := sha256(convert_to(command::text,'UTF8'));
  receipt crm_private.appointment_receipts;
  inquiry public.crm_events;
  plan public.crm_visit_appointments;
  instant text;
  at_time timestamptz;
  previous_time timestamptz;
  actual jsonb;
begin
  select * into inquiry from public.crm_events where id=target for no key update;
  if not found then raise exception 'Missing event' using errcode='CR003'; end if;
  select * into receipt from crm_private.appointment_receipts
    where actor_id=actor and request_id=submission;
  if found then
    if receipt.fingerprint <> digest then
      raise exception 'Submission changed' using errcode='CR002';
    end if;
    return jsonb_build_object('appointment_id',receipt.appointment_id,'replayed',true);
  end if;
  if inquiry.stage not in ('new_inquiry','quote_sent') then
    raise exception 'Closed event' using errcode='CR003';
  end if;
  if operation is null or operation not in ('schedule','edit','complete') then
    raise exception 'Unknown operation' using errcode='22023';
  end if;
  if operation <> 'schedule' then
    select * into plan from public.crm_visit_appointments
      where id=(command->>'appointment_id')::uuid and event_id=target
        and version=(command->>'version')::integer and completed_visit_id is null and not closed_by_event;
    if not found then raise exception 'Appointment changed' using errcode='CR003'; end if;
    previous_time := plan.scheduled_at;
  end if;

  instant := case when operation='complete' then command->>'visited_at' else command->>'scheduled_at' end;
  if instant is null or instant !~ '(Z|[+-][0-9]{2}:[0-9]{2})$' then
    raise exception 'Time zone required' using errcode='22023';
  end if;
  at_time := instant::timestamptz;
  if not isfinite(at_time) or (at_time > clock_timestamp()) = (operation='complete') then
    raise exception 'Invalid visit time' using errcode='22023';
  end if;

  if operation='complete' then
    -- The event lock and receipt protect retries. A fresh internal key cannot
    -- collide with a caller-supplied key for an unrelated walk-in.
    actual := crm_private.record_visit(target,gen_random_uuid(),at_time,command->>'note','visit_completed');
    update public.crm_visit_appointments set completed_visit_id=(actual->>'visit_id')::uuid
      where id=plan.id;
  else
    if operation='schedule' then
      insert into public.crm_visit_appointments(event_id,scheduled_at,note,scheduled_by)
        values(target,at_time,command->>'note',actor) returning * into plan;
    else
      update public.crm_visit_appointments set scheduled_at=at_time,note=command->>'note',
        scheduled_by=actor,version=version+1 where id=plan.id returning * into plan;
    end if;
    update public.crm_events set revision=revision+1,updated_by=actor,updated_at=clock_timestamp()
      where id=target returning * into inquiry;
    insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
      values(target,actor,case when operation='schedule' then 'visit_scheduled' else 'visit_rescheduled' end,
        jsonb_build_object('appointment_id',plan.id,'scheduled_at',plan.scheduled_at,
          'previous_scheduled_at',previous_time,'note',plan.note,'revision',inquiry.revision));
  end if;
  insert into crm_private.appointment_receipts(actor_id,request_id,fingerprint,appointment_id)
    values(actor,submission,digest,plan.id);
  return jsonb_build_object('appointment_id',plan.id,'replayed',false);
end $$;
revoke all on function crm_private.change_appointment(jsonb) from public, anon, authenticated, service_role;

-- Retired appointments remain auditable and do not return as work on reopen.
create function crm_private.close_appointments() returns trigger
language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  retired uuid[];
begin
  with closed as (
    update public.crm_visit_appointments set closed_by_event=true
      where event_id=new.id and completed_visit_id is null and not closed_by_event returning id
  ) select array_agg(id order by id) into retired from closed;
  if retired is not null then
    insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
      values(new.id,actor,'visits_closed',jsonb_build_object(
        'appointment_ids',retired,'stage',new.stage,'revision',new.revision));
  end if;
  return new;
end $$;
revoke all on function crm_private.close_appointments() from public, anon, authenticated, service_role;
create trigger crm_close_appointments after update of stage on public.crm_events
  for each row when (old.stage in ('new_inquiry','quote_sent') and new.stage in ('lost','converted'))
  execute function crm_private.close_appointments();
