-- Only the latest deletion can be undone. Keep its contents out of public
-- history, which is readable by every approved staff member.
create table crm_private.function_undo (
  event_id uuid primary key references public.crm_events,
  revision integer not null,
  actor uuid not null references public.crm_staff,
  removed public.crm_functions not null,
  expires_at timestamptz not null
);
revoke all on crm_private.function_undo from public, anon, authenticated, service_role;

create function crm_private.change_function(target uuid, expected_revision integer,
  operation text, selected uuid, fields jsonb)
returns integer language plpgsql set search_path = '' as $$
declare
  staff uuid := crm_private.require_active(public.crm_current_staff_id());
  next_revision integer;
  item public.crm_functions;
  changed public.crm_functions;
  activity text;
begin
  -- The conditional update serializes all writers on this event. A failed
  -- child change also rolls back the revision and audit fields.
  update public.crm_events set revision=revision+1, updated_by=staff, updated_at=clock_timestamp()
    where id=target and revision=expected_revision returning revision into next_revision;
  if not found then raise exception 'Reload event' using errcode='CR003'; end if;

  if operation in ('add','edit') then
    item := jsonb_populate_record(null::public.crm_functions, fields);
  end if;
  case operation
    when 'add' then
      activity := 'function_added';
      insert into public.crm_functions(event_id,position,name,event_date,start_time,end_time,guest_count,notes)
        select target, coalesce(max(position),0)+1, item.name,item.event_date,item.start_time,
               item.end_time,item.guest_count,item.notes from public.crm_functions where event_id=target
        returning * into changed;
    when 'edit' then
      activity := 'function_edited';
      update public.crm_functions set name=item.name,event_date=item.event_date,start_time=item.start_time,
        end_time=item.end_time,guest_count=item.guest_count,notes=item.notes
        where event_id=target and id=selected returning * into changed;
    when 'delete' then
      activity := 'function_deleted';
      if not exists (select from public.crm_functions where event_id=target and id<>selected) then
        raise exception 'Keep one function' using errcode='23514';
      end if;
      delete from public.crm_functions where event_id=target and id=selected returning * into changed;
      if found then
        -- Five seconds in the UI. Allow transit and refresh time on the server.
        delete from crm_private.function_undo where expires_at <= clock_timestamp() or event_id=target;
        insert into crm_private.function_undo values
          (target,next_revision,staff,changed,clock_timestamp()+interval '1 minute');
      end if;
    when 'restore' then
      activity := 'function_restored';
      delete from crm_private.function_undo where event_id=target and revision=expected_revision
        and actor=staff and (removed).id=selected and expires_at>clock_timestamp()
        returning (removed).* into item;
      if found then
        insert into public.crm_functions select (item).* returning * into changed;
      end if;
    else raise exception 'Invalid operation' using errcode='22023';
  end case;
  if changed.id is null then raise exception 'Reload event' using errcode='CR003'; end if;
  insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
    values(target,staff,activity,jsonb_build_object('revision',next_revision,'function_id',changed.id,'name',changed.name));
  return next_revision;
end $$;
revoke all on function crm_private.change_function(uuid,integer,text,uuid,jsonb)
  from public, anon, authenticated, service_role;
