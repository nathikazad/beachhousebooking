-- Keep contact IDs, relationships and immutable history. Replacing functions
-- in place preserves their owners and existing execution privileges.
alter table public.crm_event_contacts drop column responsibilities;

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
  for item in select value from jsonb_array_elements(payload->'follow_ups') loop
    perform crm_private.add_follow_up(target,(contacts->>(item->>'recipient_key'))::uuid,item,actor);
  end loop;
  insert into public.crm_event_history(event_id,actor_staff_id,kind) values(target,actor,'created');
  return jsonb_build_object('event_id',target,'replayed',false);
end $$;

create or replace function crm_private.edit_event_section(target uuid, expected_revision integer, item jsonb)
returns integer language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  section text := item->>'section';
  child uuid := (item->>'child_id')::uuid;
  previous_person uuid;
  previous_phone text;
  phone_to_lock text;
  person public.crm_people;
  result integer;
  details jsonb;
begin
  if section='contact' then
    select p.id,p.phone_e164 into previous_person,previous_phone
      from public.crm_event_contacts c join public.crm_people p on p.id=c.person_id
      where c.id=child and c.event_id=target and c.is_primary;
    if not found then raise exception 'Reload contact' using errcode='CR003'; end if;

    -- Use the shared phone lock key even when nobody has the new number yet.
    -- Lock distinct phones in lexical order, then the event, then the person.
    for phone_to_lock in
      select distinct phone collate "C"
      from unnest(array[previous_phone,item->>'phone']) as phones(phone)
      order by 1
    loop
      perform pg_advisory_xact_lock(hashtextextended(phone_to_lock, 6));
    end loop;
  end if;

  update public.crm_events
     set revision=revision+1, updated_by=actor, updated_at=clock_timestamp()
   where id=target and revision=expected_revision returning revision into result;
  if not found then raise exception 'Reload event' using errcode='CR003'; end if;
  details := jsonb_build_object('revision',result);

  case section
    when 'contact' then
      -- The link or number may have changed since the unlocked read.
      select p.* into person from public.crm_event_contacts c
        join public.crm_people p on p.id=c.person_id
        where c.id=child and c.event_id=target and c.is_primary
          and p.id=previous_person and p.phone_e164=previous_phone
        for update of p;
      if not found then raise exception 'Reload contact' using errcode='CR003'; end if;
      if (person.full_name,person.phone_e164) is distinct from (item->>'full_name',item->>'phone') then
        -- A correction applies only here. Preserve the link ID used by reminders,
        -- and never mutate a person shared with another wedding.
        if exists(select from public.crm_event_contacts where person_id=person.id and event_id<>target) then
          insert into public.crm_people(full_name,phone_e164,created_by)
          values(item->>'full_name',item->>'phone',actor) returning * into person;
        else
          update public.crm_people set full_name=item->>'full_name', phone_e164=item->>'phone'
            where id=person.id;
        end if;
      end if;
      update public.crm_event_contacts set person_id=person.id,
        relationship=item->>'relationship'
        where event_id=target and id=child;
      details := details || jsonb_build_object('contact_id',child,'person_id',person.id);
    when 'inquiry' then
      if item - array['section','received_on','channel','referral_source','form_number','bride_name'] <> '{}'::jsonb then
        raise exception 'Invalid inquiry field' using errcode='22023';
      end if;
      update public.crm_events set received_on=(item->>'received_on')::date,
        channel=item->>'channel', referral_source=item->>'referral_source',
        form_number=item->>'form_number', bride_name=item->>'bride_name'
        where id=target;
    when 'function' then
      update public.crm_functions set name=item->>'name', event_date=(item->>'event_date')::date,
        start_time=(item->>'start_time')::time, end_time=(item->>'end_time')::time,
        guest_count=(item->>'guest_count')::integer, notes=item->>'notes'
        where event_id=target and id=child and position=(
          select min(position) from public.crm_functions where event_id=target
        );
      if not found then raise exception 'Reload function' using errcode='CR003'; end if;
      details := details || jsonb_build_object('function_id',child,'name',item->>'name');
    else
      raise exception 'Invalid section' using errcode='22023';
  end case;
  insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
    values(target,actor,section || '_edited',details);
  return result;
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
  contacts jsonb := '{}';
  position_offset integer;
  added_functions uuid[];
  reminders uuid[] := '{}';
  added_contacts uuid[] := '{}';
begin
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
    contacts := contacts || jsonb_build_object(item->>'key',contact);
  end loop;

  select max(position) into position_offset from public.crm_functions where event_id=target;
  with added as (
    insert into public.crm_functions(event_id,position,name,event_date,start_time,end_time,guest_count,notes)
      select target,position_offset+ordinality,value->>'name',(value->>'event_date')::date,
        (value->>'start_time')::time,(value->>'end_time')::time,(value->>'guest_count')::integer,value->>'notes'
      from jsonb_array_elements(payload->'functions') with ordinality
      returning id,position
  ) select array_agg(id order by position) into added_functions from added;

  for item in select value from jsonb_array_elements(payload->'follow_ups') loop
    reminders := array_append(reminders,
      crm_private.add_follow_up(target,(contacts->>(item->>'recipient_key'))::uuid,item,actor));
  end loop;

  -- Preserve original owner, primary, notes, budget and intake provenance.
  insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
    values(target,actor,'inquiry_added',jsonb_build_object(
      'revision',next_revision,'contact_ids',added_contacts,'function_ids',added_functions,
      'follow_up_ids',reminders,'reported_roles',reported_roles,
      -- Explicit projection keeps budget, other pricing and private extensions out of history.
      'inquiry',jsonb_strip_nulls(jsonb_build_object(
        'received_on', payload->>'received_on', 'channel', payload->>'channel',
        'referral_source', payload->>'referral_source', 'form_number', payload->>'form_number',
        'bride_name', payload->>'bride_name', 'notes', payload->>'notes'
      ))
    ));
  return jsonb_build_object('event_id',target,'replayed',false);
end $$;

create or replace function crm_private.change_contact(command jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  target uuid := (command->>'event_id')::uuid;
  child uuid := (command->>'contact_id')::uuid;
  operation text := command->>'operation';
  mobile text := command->>'phone';
  original_mobile text;
  original_id uuid;
  phone_to_lock text;
  version integer;
  previous public.crm_event_contacts;
  saved public.crm_event_contacts;
  person public.crm_people;
  former_primary uuid;
  candidates jsonb;
  selected uuid := (command->'choice'->>'person_id')::uuid;
  moves jsonb := command->'moves';
  affected uuid[];
  moved uuid[];
  activity text;
  details jsonb := '{}';
begin
  -- Same sorted locks as saveMatchedInquiry, before the event lock.
  -- The revision check below rejects a change to the link while waiting.
  select p.id,p.phone_e164 into original_id,original_mobile from public.crm_event_contacts c
    join public.crm_people p on p.id=c.person_id where c.id=child and c.event_id=target;
  for phone_to_lock in
    select distinct phone collate "C" from unnest(array[original_mobile,mobile]) phones(phone)
    where phone is not null order by 1
  loop
    perform pg_advisory_xact_lock(hashtextextended(phone_to_lock,6));
  end loop;
  select revision into version from public.crm_events where id=target for no key update;
  if not found or version is distinct from (command->>'revision')::integer then
    raise exception 'Reload event' using errcode='CR003';
  end if;
  if operation in ('edit','unlink') then
    select * into previous from public.crm_event_contacts where event_id=target and id=child;
    if not found or ((command->>'primary_only')::boolean and not previous.is_primary)
      then raise exception 'Reload contact' using errcode='CR003'; end if;
    select * into person from public.crm_people
      where id=previous.person_id and id=original_id and phone_e164=original_mobile for update;
    if not found then raise exception 'Reload person' using errcode='CR003'; end if;
    details := jsonb_build_object('before',previous,'name',person.full_name,
      'before_phone_e164',person.phone_e164);
  end if;

  if operation='unlink' then
    if previous.is_primary then raise exception 'Choose another primary first' using errcode='22023'; end if;
    select coalesce(array_agg(id order by id),'{}') into affected from public.crm_follow_ups
      where event_id=target and linked_recipient_id=child;
    -- Compare the entire requested set, including duplicates. No missing or
    -- unrelated work may be silently skipped, completed or moved.
    if jsonb_typeof(moves) is distinct from 'array' or affected is distinct from
      array(select (m->>'work_id')::uuid from jsonb_array_elements(moves) m order by 1)
    then raise exception 'Review all reminders' using errcode='22023'; end if;
    with changed as (
      update public.crm_follow_ups f set recipient_contact_id=c.id
      from jsonb_array_elements(moves) m join public.crm_event_contacts c
        on c.id=(m->>'recipient_id')::uuid and c.event_id=target and c.id<>child
      where f.id=(m->>'work_id')::uuid and f.event_id=target and f.linked_recipient_id=child
      returning f.id
    ) select coalesce(array_agg(id order by id),'{}') into moved from changed;
    if moved<>affected then raise exception 'Choose another recipient' using errcode='22023'; end if;
    delete from public.crm_event_contacts where id=child and event_id=target;
    activity := 'contact_unlinked';
    details := details || jsonb_build_object('moves',moves);
  elsif operation in ('add','edit') then
    if operation='add' then
      -- Lock the selected person before comparing the reviewed name and phone.
      if selected is not null then
        select * into person from public.crm_people where id=selected and phone_e164=mobile for share;
        if not found then raise exception 'Review person' using errcode='CR003'; end if;
      end if;
      select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',full_name) order by id),'[]')
        into candidates from public.crm_people where phone_e164=mobile;
      if coalesce(command->'choice'->'reviewed','[]') <> candidates then
        return jsonb_build_object('matches',candidates);
      end if;
      if selected is null then
        insert into public.crm_people(full_name,phone_e164,created_by)
          values(command->>'full_name',mobile,actor) returning * into person;
      end if;
      insert into public.crm_event_contacts(event_id,person_id,is_primary,relationship)
        values(target,person.id,false,command->>'relationship')
        returning * into saved;
      activity := 'contact_added';
    else
      -- A correction is local to this event. Keep the recipient link stable.
      if (person.full_name,person.phone_e164) is distinct from (command->>'full_name',mobile) then
        if exists(select from public.crm_event_contacts where person_id=person.id and event_id<>target) then
          insert into public.crm_people(full_name,phone_e164,created_by)
            values(command->>'full_name',mobile,actor) returning * into person;
        else
          update public.crm_people set full_name=command->>'full_name',phone_e164=mobile
            where id=person.id returning * into person;
        end if;
      end if;
      if (command->>'make_primary')::boolean and not previous.is_primary then
        update public.crm_event_contacts set is_primary=false where event_id=target and is_primary
          returning id into former_primary;
        details := details || jsonb_build_object('former_primary_id',former_primary);
      end if;
      update public.crm_event_contacts set person_id=person.id,
        relationship=command->>'relationship',
        is_primary=previous.is_primary or former_primary is not null
        where id=child and event_id=target returning * into saved;
      activity := 'contact_edited';
    end if;
    child := saved.id;
    details := details || jsonb_build_object('after',saved,'person_id',person.id,'full_name',person.full_name,
      'phone_e164',person.phone_e164);
  else
    raise exception 'Invalid contact operation' using errcode='22023';
  end if;

  update public.crm_events set revision=revision+1, updated_by=actor, updated_at=clock_timestamp()
    where id=target returning revision into version;
  insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
    values(target,actor,activity,details || jsonb_build_object('contact_id',child,'revision',version));
  return jsonb_build_object('revision',version);
end $$;
