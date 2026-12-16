-- Extend the shared operation so the older change_function entry point also
-- retains stays on delete and Undo. The inner operation still owns choices,
-- revision checks, activity and the same-actor restore deadline.
alter table crm_private.function_undo add column stays jsonb;
alter function crm_private.change_function_with_choices(uuid,integer,text,uuid,jsonb)
  rename to change_function_services;

create function crm_private.change_function_with_choices(target uuid, expected_revision integer,
  operation text, selected uuid, fields jsonb)
returns integer language plpgsql set search_path = '' as $$
declare
  staff uuid := crm_private.require_active(public.crm_current_staff_id());
  snapshot jsonb;
  next_revision integer;
begin
  if operation in ('delete','restore') then
    perform 1 from public.crm_events where id=target and revision=expected_revision for update;
    if not found then raise exception 'Reload event' using errcode='CR003'; end if;
    if operation='delete' then
      select jsonb_agg(to_jsonb(s) - 'function_id' - 'position' order by s.position)
        into snapshot from public.crm_stays s
        join public.crm_functions f on f.id=s.function_id where f.id=selected and f.event_id=target;
    else
      select u.stays into snapshot from crm_private.function_undo u
        where u.event_id=target and u.actor=staff and u.revision=expected_revision and (u.removed).id=selected;
    end if;
  end if;

  next_revision := crm_private.change_function_services(target,expected_revision,operation,selected,fields);
  if operation='delete' then
    update crm_private.function_undo set stays=snapshot where event_id=target and revision=next_revision;
  elsif operation='restore' and snapshot is not null then
    perform crm_private.write_function_stays(target,selected,snapshot);
  elsif operation in ('add','edit') and fields ? 'stays' then
    if operation='add' then
      select id into selected from public.crm_functions where event_id=target order by position desc limit 1;
    end if;
    perform crm_private.write_function_stays(target,selected,fields->'stays');
  end if;
  return next_revision;
end $$;
revoke all on function crm_private.change_function_with_choices(uuid,integer,text,uuid,jsonb)
  from public, anon, authenticated, service_role;
