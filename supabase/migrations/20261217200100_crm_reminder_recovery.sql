-- Never acknowledge fresh legacy intake and silently discard its work.
-- Exact create receipts and actor-scoped inquiry receipts still replay.
drop trigger crm_blank_legacy_task on public.crm_follow_ups;
drop function crm_private.guard_blank_legacy_task();

create or replace function crm_private.legacy_task(action text, note text) returns text
language sql immutable set search_path = '' as $$
  with source as (
    select case action when 'call' then 'Call' when 'send_quote' then 'Send quote'
      when 'visit' then 'Visit' else 'Other' end as label, nullif(btrim(note),'') as body
  )
  select case when body is null or body !~ '[^[:space:]]' then label
    when action='other' or lower(body)=lower(label) or lower(body) like lower(label)||' %' then body
    else label||' · '||body end from source
$$;

create or replace function crm_private.create_event(payload jsonb)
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

  if payload ? 'follow_ups' and payload->'follow_ups' <> '[]'::jsonb then
    raise exception 'Refresh intake before saving' using errcode='22023';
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
    insert into public.crm_event_contacts(event_id,person_id,is_primary,relationship)
      values(target,person,(item->>'is_primary')::boolean,item->>'relationship')
      returning id into contact;
    contacts := contacts || jsonb_build_object(item->>'key',contact);
  end loop;

  insert into public.crm_functions(event_id,position,name,event_date,start_time,end_time,guest_count,notes)
    select target,ordinality,value->>'name',(value->>'event_date')::date,
      (value->>'start_time')::time,(value->>'end_time')::time,(value->>'guest_count')::integer,value->>'notes'
    from jsonb_array_elements(payload->'functions') with ordinality;
  insert into public.crm_event_history(event_id,actor_staff_id,kind) values(target,actor,'created');
  return jsonb_build_object('event_id',target,'replayed',false);
end $$;

create or replace function crm_private.add_inquiry(target uuid, expected_revision integer, payload jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  next_revision integer;
  item jsonb;
  person uuid;
  contact uuid;
  linked public.crm_event_contacts;
  reported_roles jsonb := '[]';
  position_offset integer;
  added_functions uuid[];
  added_contacts uuid[] := '{}';
begin
  if payload ? 'follow_ups' and payload->'follow_ups' <> '[]'::jsonb then
    raise exception 'Refresh intake before saving' using errcode='22023';
  end if;
  update public.crm_events set revision=revision+1, updated_by=actor, updated_at=clock_timestamp()
    where id=target and revision=expected_revision and stage in ('new_inquiry','quote_sent')
    returning revision into next_revision;
  if not found then raise exception 'Review event again' using errcode='CR003'; end if;

  for item in select value from jsonb_array_elements(payload->'contacts') loop
    person := (item->>'existing_person_id')::uuid;
    if person is null then
      insert into public.crm_people(full_name,phone_e164,created_by)
        values(item->>'full_name',item->>'phone',actor) returning id into person;
    end if;
    select * into linked from public.crm_event_contacts where event_id=target and person_id=person;
    if not found then
      insert into public.crm_event_contacts(event_id,person_id,is_primary,relationship)
        values(target,person,false,item->>'relationship') returning id into contact;
      added_contacts := array_append(added_contacts,contact);
    else
      contact := linked.id;
      -- A repeat inquiry is evidence of what was said, not a role edit.
      if item->>'relationship' is not null and item->>'relationship' is distinct from linked.relationship then
        reported_roles := reported_roles || jsonb_build_object(
          'contact_id',contact, 'relationship',item->>'relationship');
      end if;
    end if;
  end loop;

  select max(position) into position_offset from public.crm_functions where event_id=target;
  with added as (
    insert into public.crm_functions(event_id,position,name,event_date,start_time,end_time,guest_count,notes)
      select target,position_offset+ordinality,value->>'name',(value->>'event_date')::date,
        (value->>'start_time')::time,(value->>'end_time')::time,(value->>'guest_count')::integer,value->>'notes'
      from jsonb_array_elements(payload->'functions') with ordinality
      returning id,position
  ) select array_agg(id order by position) into added_functions from added;

  -- Preserve original owner, primary, notes, budget and intake provenance.
  insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
    values(target,actor,'inquiry_added',jsonb_build_object(
      'revision',next_revision,'contact_ids',added_contacts,'function_ids',added_functions,
      'reported_roles',reported_roles,
      -- Explicit projection keeps budget, other pricing and private extensions out of history.
      'inquiry',jsonb_strip_nulls(jsonb_build_object(
        'received_on', payload->>'received_on', 'channel', payload->>'channel',
        'referral_source', payload->>'referral_source', 'form_number', payload->>'form_number',
        'bride_name', payload->>'bride_name', 'notes', payload->>'notes'
      ))
    ));
  return jsonb_build_object('event_id',target,'replayed',false);
end $$;

-- Recover existing receipts first. Limit only newly written text and
-- require the deletion's recorded revision, even for a newer caller.
create or replace function crm_private.change_follow_up(command jsonb) returns integer
language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  target uuid := (command->>'event_id')::uuid;
  submission uuid := (command->>'request_id')::uuid;
  digest bytea := sha256(convert_to(command::text,'UTF8'));
  receipt crm_private.follow_up_receipts;
  inquiry public.crm_events;
  operation text := command->>'operation';
  work uuid := (command->>'work_id')::uuid;
  item jsonb := nullif(command->'item','null'::jsonb);
  previous public.crm_follow_ups;
  current_work public.crm_follow_ups;
  activity text;
  saved_revision integer;
begin
  select * into inquiry from public.crm_events where id=target for no key update;
  if not found then raise exception 'Reload event' using errcode='CR003'; end if;

  select * into receipt from crm_private.follow_up_receipts
    where event_id=target and actor_id=actor and request_id=submission;
  if found then
    if receipt.fingerprint <> digest then raise exception 'Changed retry' using errcode='CR002'; end if;
    return receipt.revision;
  end if;
  if inquiry.stage not in ('new_inquiry','quote_sent')
    or inquiry.revision is distinct from (command->>'revision')::integer
  then raise exception 'Reload event' using errcode='CR003'; end if;

  -- Old commands can retrieve an exact receipt above, never create new
  -- recipient-based work. Check the clock only after recovering a retry.
  if operation in ('add','edit') then
    if item is null or jsonb_typeof(item->'task') is distinct from 'string'
       or char_length(item->>'task') > 2000
       or item - 'task' - 'due_at' <> '{}'::jsonb
       or coalesce(item->>'due_at','') !~ '(Z|[+-][0-9]{2}:[0-9]{2})$'
       or (item->>'due_at')::timestamptz <= clock_timestamp()
    then raise exception 'Invalid reminder' using errcode='22023'; end if;
  elsif item is not null then
    raise exception 'Unexpected item' using errcode='22023';
  end if;

  if operation='add' and work is null then
    insert into public.crm_follow_ups(event_id,assignee_staff_id,task,due_at,created_by)
      values(target,actor,item->>'task',(item->>'due_at')::timestamptz,actor)
      returning * into current_work;
    activity := 'follow_up_added';
  else
    select * into previous from public.crm_follow_ups where id=work and event_id=target
      and completed_at is null for update;
    if not found or (previous.deleted_at is not null) <> (operation='restore')
    then raise exception 'Reload reminder' using errcode='CR003'; end if;

    case operation
      when 'edit' then
        update public.crm_follow_ups set task=item->>'task',due_at=(item->>'due_at')::timestamptz
          where id=work returning * into current_work;
        activity := case when previous.due_at<>current_work.due_at then 'follow_up_rescheduled'
          else 'follow_up_edited' end;
      when 'complete' then
        update public.crm_follow_ups set completed_by=actor,completed_at=clock_timestamp()
          where id=work returning * into current_work;
        activity := 'follow_up_completed';
      when 'delete' then
        update public.crm_follow_ups set deleted_by=actor,deleted_at=clock_timestamp()
          where id=work returning * into current_work;
        activity := 'follow_up_deleted';
      when 'restore' then
        if previous.deleted_by is distinct from actor or previous.deleted_at < clock_timestamp()-interval '1 minute'
           or not exists (
             select 1 from public.crm_event_history h where h.event_id=target and h.kind='follow_up_deleted'
               and h.details->>'follow_up_id'=work::text and h.details->>'revision'=inquiry.revision::text
           )
        then raise exception 'Undo expired' using errcode='CR003'; end if;
        perform crm_private.require_active(previous.assignee_staff_id);
        update public.crm_follow_ups set deleted_by=null,deleted_at=null
          where id=work returning * into current_work;
        activity := 'follow_up_restored';
      else raise exception 'Invalid operation' using errcode='22023';
    end case;
  end if;
  saved_revision := inquiry.revision;
  if previous is distinct from current_work then
    update public.crm_events set revision=revision+1,updated_by=actor,updated_at=clock_timestamp()
      where id=target returning revision into saved_revision;
    insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
      values(target,actor,activity,jsonb_build_object('follow_up_id',current_work.id,
        'assignee_staff_id',current_work.assignee_staff_id,'revision',saved_revision,
        'before',previous,'after',current_work));
  end if;
  insert into crm_private.follow_up_receipts(event_id,actor_id,request_id,fingerprint,revision)
    values(target,actor,submission,digest,saved_revision);
  return saved_revision;
end $$;
