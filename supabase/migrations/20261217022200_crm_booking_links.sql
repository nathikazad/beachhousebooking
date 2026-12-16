-- Booking can delete a record. Keep its number as evidence, never as a FK.
create table crm_private.booking_references (
  booking_id bigint primary key check (booking_id > 0),
  event_id uuid not null references public.crm_events,
  verified_status text not null check (verified_status in ('preconfirmed','confirmed')),
  verified_by uuid not null references public.crm_staff,
  verified_at timestamptz not null default clock_timestamp(),
  details_hash text not null,
  previous_stage text not null check (previous_stage in ('new_inquiry','quote_sent')),
  revision integer not null,
  unique(event_id,booking_id),
  unique(event_id,revision)
);

alter table public.crm_functions add unique(event_id,id);
create table crm_private.booking_coverage (
  event_id uuid not null,
  booking_id bigint not null,
  function_id uuid not null,
  primary key(booking_id,function_id),
  foreign key(event_id,booking_id) references crm_private.booking_references(event_id,booking_id),
  foreign key(event_id,function_id) references public.crm_functions(event_id,id) on delete restrict,
  -- Retain the mapping when a replacement or explicit reopening retires it.
  retired_at timestamptz
);
create unique index booking_current_mapping on crm_private.booking_coverage(function_id)
  where retired_at is null;

create table crm_private.booking_receipts (
  event_id uuid not null references public.crm_events,
  actor_id uuid not null references public.crm_staff,
  request_id uuid not null,
  fingerprint text not null,
  revision integer not null,
  primary key(event_id,actor_id,request_id)
);
alter table crm_private.booking_references enable row level security;
alter table crm_private.booking_coverage enable row level security;
alter table crm_private.booking_receipts enable row level security;
revoke all on crm_private.booking_references, crm_private.booking_coverage, crm_private.booking_receipts
  from public, anon, authenticated, service_role;

-- Apply equally to legacy section edits, the function editor and Undo.
create function crm_private.guard_booking_schedule() returns trigger
language plpgsql set search_path = '' as $$
declare
  target uuid;
  selected uuid;
begin
  if tg_table_name='crm_function_choices' then
    selected := case when tg_op='DELETE' then old.function_id else new.function_id end;
    if tg_op='UPDATE' and new.venues=old.venues then return new; end if;
    if tg_op='INSERT' and cardinality(new.venues)=0 then return new; end if;
  else
    target := case when tg_op='DELETE' then old.event_id else new.event_id end;
    if tg_op='INSERT' then
      if exists(select from public.crm_events where id=target and stage='converted') then
        raise exception 'Reopen before adding functions' using errcode='23514';
      end if;
      return new;
    end if;
    selected := old.id;
    if tg_op='UPDATE' and (new.name,new.event_date,new.start_time,new.end_time)
      is not distinct from (old.name,old.event_date,old.start_time,old.end_time) then return new; end if;
    -- Removing the last unresolved function must not silently convert a partial event.
    if tg_op='DELETE' and not exists (
      select from public.crm_functions f where f.event_id=target and f.id<>selected
        and not exists(select from crm_private.booking_coverage c
                       where c.function_id=f.id and c.retired_at is null)
    ) then raise exception 'Keep an unresolved function' using errcode='23514'; end if;
  end if;
  if exists(select from crm_private.booking_coverage where function_id=selected and retired_at is null)
    then raise exception 'Function linked to Booking' using errcode='23514'; end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
revoke all on function crm_private.guard_booking_schedule() from public, anon, authenticated, service_role;
create trigger crm_guard_booking_function before insert or update or delete on public.crm_functions
  for each row execute function crm_private.guard_booking_schedule();
-- AFTER avoids treating the tentative INSERT of an upsert as a venue change.
create trigger crm_guard_booking_venues after insert or update or delete on public.crm_function_choices
  for each row execute function crm_private.guard_booking_schedule();
