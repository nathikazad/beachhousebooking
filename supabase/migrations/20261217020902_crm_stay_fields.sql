-- The same seven fields define the private Undo value and the keys a caller
-- can send. A partial row may omit any of them, but never supply its own ID.
create function crm_private.stay_fields(item public.crm_stays)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('property',item.property,'guest_count',item.guest_count,
    'arrival_date',item.arrival_date,'arrival_time',item.arrival_time,
    'departure_date',item.departure_date,'departure_time',item.departure_time,'notes',item.notes)
$$;
revoke all on function crm_private.stay_fields(public.crm_stays)
  from public, anon, authenticated, service_role;

create or replace function crm_private.write_function_stays(target uuid, selected uuid, stays jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  allowed text[] := array(select jsonb_object_keys(crm_private.stay_fields(null::public.crm_stays)));
begin
  perform crm_private.require_active(public.crm_current_staff_id());
  if not exists (select from public.crm_functions where event_id=target and id=selected) then
    raise exception 'Reload event' using errcode='CR003';
  end if;
  if jsonb_typeof(stays) is distinct from 'array' or exists (
    select from jsonb_array_elements(stays)
      where jsonb_typeof(value) <> 'object' or value - allowed <> '{}'::jsonb
  ) then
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

-- Intake, matched append and a saved add all append consecutive positions
-- under the same event lock. Resolve each parent once for both kinds of detail.
create function crm_private.insert_function_details(target uuid, items jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  previous_position integer;
  submitted record;
begin
  perform crm_private.require_active(public.crm_current_staff_id());
  select max(position) - jsonb_array_length(items) into previous_position
    from public.crm_functions where event_id=target;
  for submitted in
    select f.id, i.value
      from jsonb_array_elements(items) with ordinality i
      left join public.crm_functions f on f.event_id=target and f.position=previous_position+i.ordinality
      where i.value ?| array['choices','stays']
  loop
    if submitted.value ? 'choices' then
      perform crm_private.write_function_choices(target,submitted.id,submitted.value->'choices');
    end if;
    if submitted.value ? 'stays' then
      perform crm_private.write_function_stays(target,submitted.id,submitted.value->'stays');
    end if;
  end loop;
end $$;
revoke all on function crm_private.insert_function_details(uuid,jsonb)
  from public, anon, authenticated, service_role;

create or replace function crm_private.change_function_with_choices(target uuid, expected_revision integer,
  operation text, selected uuid, fields jsonb)
returns integer language plpgsql set search_path = '' as $$
declare
  snapshot jsonb;
  next_revision integer;
begin
  perform crm_private.require_active(public.crm_current_staff_id());
  if operation in ('delete','restore') then
    -- Lock before reading. The inner operation alone decides whether the
    -- caller can consume this event's single Undo row, including its expiry.
    perform 1 from public.crm_events where id=target and revision=expected_revision for update;
    if not found then raise exception 'Reload event' using errcode='CR003'; end if;
    if operation='delete' then
      select jsonb_agg(crm_private.stay_fields(s) order by s.position)
        into snapshot from public.crm_stays s
        join public.crm_functions f on f.id=s.function_id where f.id=selected and f.event_id=target;
    else
      select stays into snapshot from crm_private.function_undo where event_id=target;
    end if;
  end if;

  -- Defer choices only for an add, when we do not yet know the new ID.
  next_revision := crm_private.change_function_services(target,expected_revision,operation,selected,
    case when operation='add' then fields - 'choices' else fields end);
  if operation='delete' then
    update crm_private.function_undo set stays=snapshot where event_id=target and revision=next_revision;
  elsif operation='restore' and snapshot is not null then
    perform crm_private.write_function_stays(target,selected,snapshot);
  elsif operation='add' then
    perform crm_private.insert_function_details(target,jsonb_build_array(fields));
  elsif operation='edit' and fields ? 'stays' then
    perform crm_private.write_function_stays(target,selected,fields->'stays');
  end if;
  return next_revision;
end $$;
-- CREATE OR REPLACE preserves the existing functions' private ACLs.
