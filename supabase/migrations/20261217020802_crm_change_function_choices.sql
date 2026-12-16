-- Keep deleted choices exactly as long as the approved actor's Undo record.
alter table crm_private.function_undo add column choices jsonb;

create function crm_private.change_function_with_choices(target uuid, expected_revision integer,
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
      select to_jsonb(c)-'function_id' into snapshot from public.crm_function_choices c
        join public.crm_functions f on f.id=c.function_id where f.id=selected and f.event_id=target;
    else
      select u.choices into snapshot from crm_private.function_undo u
        where u.event_id=target and u.actor=staff and u.revision=expected_revision and (u.removed).id=selected;
    end if;
  end if;

  next_revision := crm_private.change_function(target,expected_revision,operation,selected,fields);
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
