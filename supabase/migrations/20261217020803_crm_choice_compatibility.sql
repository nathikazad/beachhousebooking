-- Keep the complete wire value independent of future storage-only columns.
create function crm_private.choice_fields(item public.crm_function_choices)
returns jsonb language sql immutable strict set search_path = '' as $$
  select jsonb_build_object('venues',item.venues,'dj',item.dj,'kitchen',item.kitchen,
    'valet',item.valet,'beach_setup',item.beach_setup,'stay_requested',item.stay_requested,
    'service_notes',item.service_notes)
$$;
revoke all on function crm_private.choice_fields(public.crm_function_choices)
  from public, anon, authenticated, service_role;

create or replace function crm_private.write_function_choices(target uuid, selected uuid, choices jsonb)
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
  if choices is distinct from crm_private.choice_fields(item) then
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

-- Keep BH-7's implementation and its private permissions. Route both server
-- versions through one operation so a delete from an older server is safe to undo.
alter function crm_private.change_function(uuid,integer,text,uuid,jsonb)
  rename to change_function_schedule;

create or replace function crm_private.change_function_with_choices(target uuid, expected_revision integer,
  operation text, selected uuid, fields jsonb)
returns integer language plpgsql set search_path = '' as $$
declare
  staff uuid := crm_private.require_active(public.crm_current_staff_id());
  snapshot jsonb;
  next_revision integer;
begin
  -- Serialize the snapshot with BH-7's revision check, including a concurrent Undo.
  if operation in ('delete','restore') then
    perform 1 from public.crm_events where id=target and revision=expected_revision for update;
    if not found then raise exception 'Reload event' using errcode='CR003'; end if;
    if operation='delete' then
      select crm_private.choice_fields(c) into snapshot from public.crm_function_choices c
        join public.crm_functions f on f.id=c.function_id where f.id=selected and f.event_id=target;
    else
      select u.choices into snapshot from crm_private.function_undo u
        where u.event_id=target and u.actor=staff and u.revision=expected_revision and (u.removed).id=selected;
    end if;
  end if;

  next_revision := crm_private.change_function_schedule(target,expected_revision,operation,selected,fields);
  if operation='delete' then
    update crm_private.function_undo set choices=snapshot where event_id=target and revision=next_revision;
  elsif operation='restore' and snapshot is not null then
    perform crm_private.write_function_choices(target,selected,snapshot);
  elsif operation='add' and fields ? 'choices' then
    perform crm_private.insert_function_choices(target,jsonb_build_array(fields));
  elsif operation='edit' and fields ? 'choices' then
    perform crm_private.write_function_choices(target,selected,fields->'choices');
  end if;
  return next_revision;
end $$;
revoke all on function crm_private.change_function_with_choices(uuid,integer,text,uuid,jsonb)
  from public, anon, authenticated, service_role;

create function crm_private.change_function(target uuid, expected_revision integer,
  operation text, selected uuid, fields jsonb)
returns integer language sql set search_path = '' as $$
  select crm_private.change_function_with_choices(target,expected_revision,operation,selected,fields)
$$;
revoke all on function crm_private.change_function(uuid,integer,text,uuid,jsonb)
  from public, anon, authenticated, service_role;
