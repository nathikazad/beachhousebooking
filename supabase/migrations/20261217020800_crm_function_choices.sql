-- Requested spaces only. This catalogue is independent of Booking inventory.
create function crm_private.ordered_venues(selected text[]) returns text[]
language sql immutable strict set search_path = '' as $$
  select array(
    select venue from unnest(array['Blue House','Glass House','Annex','Meadow Lane','Le Chalet','Villa Armati'])
      with ordinality as catalog(venue, position)
    where venue = any(selected) order by position
  )
$$;
revoke all on function crm_private.ordered_venues(text[]) from public, anon, authenticated, service_role;

-- No row for a legacy function. NULL is unanswered, distinct from an explicit Unsure.
create table public.crm_function_choices (
  function_id uuid primary key references public.crm_functions on delete cascade,
  venues text[] not null check (venues = crm_private.ordered_venues(venues)),
  dj text check (dj in ('yes','no','unsure')),
  kitchen text check (kitchen in ('yes','no','unsure')),
  valet text check (valet in ('yes','no','unsure')),
  beach_setup text check (beach_setup in ('yes','no','unsure')),
  stay_requested text check (stay_requested in ('yes','no','unsure')),
  service_notes text check (btrim(service_notes) <> '')
);
alter table public.crm_function_choices enable row level security;
revoke all on public.crm_function_choices from public, anon, authenticated, service_role;
grant select on public.crm_function_choices to authenticated;
create policy crm_staff_read on public.crm_function_choices for select to authenticated
  using ((select public.crm_current_staff_id()) is not null);

-- Called only inside the operation that owns the event lock, revision and history.
create function crm_private.write_function_choices(target uuid, selected uuid, choices jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  item public.crm_function_choices;
begin
  perform crm_private.require_active(public.crm_current_staff_id());
  if not exists (select from public.crm_functions where event_id=target and id=selected) then
    raise exception 'Reload event' using errcode='CR003';
  end if;
  item := jsonb_populate_record(null::public.crm_function_choices, choices);
  -- Require the complete value, including explicit clears. Never accept a client-supplied ID.
  if choices is distinct from (to_jsonb(item) - 'function_id') then
    raise exception 'Invalid choices' using errcode='22023';
  end if;
  insert into public.crm_function_choices(function_id,venues,dj,kitchen,valet,beach_setup,stay_requested,service_notes)
    values(selected,item.venues,item.dj,item.kitchen,item.valet,item.beach_setup,item.stay_requested,item.service_notes)
    on conflict (function_id) do update set venues=excluded.venues,dj=excluded.dj,kitchen=excluded.kitchen,
      valet=excluded.valet,beach_setup=excluded.beach_setup,stay_requested=excluded.stay_requested,
      service_notes=excluded.service_notes;
end $$;
revoke all on function crm_private.write_function_choices(uuid,uuid,jsonb)
  from public, anon, authenticated, service_role;

-- Both intake paths append consecutive positions while holding the parent lock.
-- Existing positions can have gaps. Display order and function names are irrelevant.
create function crm_private.insert_function_choices(target uuid, items jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  previous_position integer;
  submitted record;
begin
  perform crm_private.require_active(public.crm_current_staff_id());
  select max(position) - jsonb_array_length(items) into previous_position
    from public.crm_functions where event_id=target;
  for submitted in
    select f.id, i.value->'choices' as choices
      from jsonb_array_elements(items) with ordinality i
      left join public.crm_functions f on f.event_id=target and f.position=previous_position+i.ordinality
      where i.value ? 'choices'
  loop
    perform crm_private.write_function_choices(target,submitted.id,submitted.choices);
  end loop;
end $$;
revoke all on function crm_private.insert_function_choices(uuid,jsonb)
  from public, anon, authenticated, service_role;
