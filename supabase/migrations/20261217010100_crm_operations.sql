-- Server only. The adapter sets the verified Auth subject inside this transaction.
create function crm_private.add_follow_up(target uuid, recipient uuid, item jsonb, actor uuid)
returns uuid language plpgsql set search_path = '' as $$
declare result uuid;
begin
  if item->>'due_at' !~ '(Z|[+-][0-9]{2}:[0-9]{2})$' then
    raise exception 'Reminder requires a time zone' using errcode='22023';
  end if;
  insert into public.crm_follow_ups(event_id,recipient_contact_id,assignee_staff_id,action,due_at,note,created_by)
  values(target,recipient,crm_private.require_active((item->>'assignee_staff_id')::uuid),
    item->>'action',(item->>'due_at')::timestamptz,item->>'note',actor)
  returning id into result;
  return result;
end $$;

create function crm_private.create_event(payload jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  fingerprint bytea := sha256(convert_to(payload::text,'UTF8'));
  target uuid;
  existing public.crm_events;
  item jsonb;
  person uuid;
  contact uuid;
  contacts jsonb := '{}';
begin
  insert into public.crm_events(owner_staff_id, received_on, channel, referral_source, form_number,
    bride_name, budget_paise, notes, created_by, updated_by, request_id, request_hash)
  values((payload->>'owner_staff_id')::uuid, (payload->>'received_on')::date, payload->>'channel',
    payload->>'referral_source', payload->>'form_number', payload->>'bride_name',
    (payload->>'budget_paise')::bigint, payload->>'notes', actor, actor, (payload->>'request_id')::uuid, fingerprint)
  on conflict (created_by,request_id) do nothing returning id into target;
  if target is null then
    select * into strict existing from public.crm_events
      where created_by=actor and request_id=(payload->>'request_id')::uuid;
    if existing.request_hash <> fingerprint then
      raise exception 'Submission changed' using errcode='CR002';
    end if;
    return jsonb_build_object('event_id',existing.id,'replayed',true);
  end if;

  perform crm_private.require_active((payload->>'owner_staff_id')::uuid);
  for item in select value from jsonb_array_elements(payload->'contacts') loop
    if coalesce(btrim(item->>'key'),'')='' or contacts ? (item->>'key') then
      raise exception 'Missing or duplicate contact key' using errcode='22023';
    end if;
    if item ? 'existing_person_id' then
      if item ? 'phone' or item ? 'full_name' then
        raise exception 'Choose an existing or new person' using errcode='22023';
      end if;
      person := (item->>'existing_person_id')::uuid;
    else
      insert into public.crm_people(full_name,phone_e164,created_by)
        values(item->>'full_name',item->>'phone',actor) returning id into person;
    end if;
    insert into public.crm_event_contacts(event_id,person_id,is_primary,relationship,responsibilities)
      values(target,person,(item->>'is_primary')::boolean,item->>'relationship',item->>'responsibilities')
      returning id into contact;
    contacts := contacts || jsonb_build_object(item->>'key',contact);
  end loop;

  insert into public.crm_functions(event_id,position,name,event_date,start_time,end_time,guest_count,notes)
    select target,ordinality,value->>'name',(value->>'event_date')::date,
      (value->>'start_time')::time,(value->>'end_time')::time,(value->>'guest_count')::integer,value->>'notes'
    from jsonb_array_elements(payload->'functions') with ordinality;
  for item in select value from jsonb_array_elements(payload->'follow_ups') loop
    perform crm_private.add_follow_up(target,(contacts->>(item->>'recipient_key'))::uuid,item,actor);
  end loop;
  insert into public.crm_event_history(event_id,actor_staff_id,kind) values(target,actor,'created');
  return jsonb_build_object('event_id',target,'replayed',false);
end $$;

create function crm_private.edit_notes(target uuid, expected_revision integer, notes_text text)
returns integer language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  result integer;
begin
  update public.crm_events set notes=notes_text, revision=revision+1, updated_by=actor, updated_at=clock_timestamp()
    where id=target and revision=expected_revision returning revision into result;
  if not found then raise exception 'Reload event' using errcode='CR003'; end if;
  insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
    values(target,actor,'notes_edited',jsonb_build_object('revision',result));
  return result;
end $$;

create function crm_private.complete_follow_up(target uuid, work uuid, replacement jsonb default null)
returns uuid language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  next_id uuid;
begin
  -- Serialize changes before inspecting children. At READ COMMITTED the next
  -- statement sees a competing completion that committed while we waited.
  perform 1 from public.crm_events where id=target and stage in ('new_inquiry','quote_sent')
    for no key update;
  if not found then raise exception 'Reload event' using errcode='CR003'; end if;
  update public.crm_follow_ups set completed_by=actor,completed_at=clock_timestamp()
    where id=work and event_id=target and completed_at is null;
  if not found then raise exception 'Reload follow-ups' using errcode='CR003'; end if;
  if replacement is not null then
    next_id := crm_private.add_follow_up(target,(replacement->>'recipient_contact_id')::uuid,replacement,actor);
  end if;
  if not exists (select from public.crm_follow_ups where event_id=target and completed_at is null)
  then raise exception 'Schedule another follow-up or close the inquiry' using errcode='CR001'; end if;
  update public.crm_events set revision=revision+1,updated_by=actor,updated_at=clock_timestamp() where id=target;
  insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
    values(target,actor,'follow_up_completed',jsonb_build_object('follow_up_id',work,'next_id',next_id));
  return next_id;
end $$;
revoke all on all functions in schema crm_private from public, anon, authenticated, service_role;
