-- A function owns an ordered set of requests. Nothing here represents inventory.
create table public.crm_stays (
  function_id uuid not null references public.crm_functions on delete cascade,
  position integer not null check (position > 0),
  property text check (btrim(property) <> ''),
  guest_count integer check (guest_count >= 0),
  arrival_date date,
  arrival_time time check (arrival_time < time '24:00' and extract(second from arrival_time) = 0),
  departure_date date,
  departure_time time check (departure_time < time '24:00' and extract(second from departure_time) = 0),
  notes text check (btrim(notes) <> ''),
  primary key (function_id, position),
  check (num_nonnulls(property,guest_count,arrival_date,arrival_time,departure_date,departure_time,notes) > 0),
  -- SQL's unknown result allows partial answers, including a missing time on the same day.
  check (departure_date > arrival_date or
         (departure_date = arrival_date and departure_time > arrival_time))
);

alter table public.crm_stays enable row level security;
revoke all on public.crm_stays from public, anon, authenticated, service_role;
grant select on public.crm_stays to authenticated;
create policy crm_staff_read on public.crm_stays for select to authenticated
  using ((select public.crm_current_staff_id()) is not null);

-- The caller owns the event lock, revision and history. No IDs come from a stay.
create function crm_private.write_function_stays(target uuid, selected uuid, stays jsonb)
returns void language plpgsql set search_path = '' as $$
begin
  perform crm_private.require_active(public.crm_current_staff_id());
  if not exists (select from public.crm_functions where event_id=target and id=selected) then
    raise exception 'Reload event' using errcode='CR003';
  end if;
  if jsonb_typeof(stays) is distinct from 'array' then
    raise exception 'Invalid stays' using errcode='22023';
  end if;
  delete from public.crm_stays where function_id=selected;
  insert into public.crm_stays(function_id,position,property,guest_count,arrival_date,arrival_time,
                               departure_date,departure_time,notes)
    select selected,ordinality,value->>'property',(value->>'guest_count')::integer,
      (value->>'arrival_date')::date,(value->>'arrival_time')::time,
      (value->>'departure_date')::date,(value->>'departure_time')::time,value->>'notes'
    from jsonb_array_elements(stays) with ordinality;
end $$;
revoke all on function crm_private.write_function_stays(uuid,uuid,jsonb)
  from public, anon, authenticated, service_role;
