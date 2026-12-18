-- A month is an answer in its own right. No default, sentinel day or
-- backfill. Existing dates and the row snapshots used by Undo stay intact.
alter table public.crm_functions add column event_month text,
  add constraint crm_function_month check (
    event_month is null or (
      event_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' and left(event_month,4)<>'0000'
      and event_date is null and start_time is null and end_time is null
    )
  );

-- Older forms allowed times without a date. Preserve them verbatim on
-- unrelated edits and on an authenticated Undo. Never create new ones.
create function crm_private.guard_function_time() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op='UPDATE' and old.event_date is null
     and (old.start_time,old.end_time) is not distinct from (new.start_time,new.end_time)
  then return new; end if;
  if tg_op='INSERT' and exists (
    select from crm_private.function_undo u where u.event_id=new.event_id
      and u.actor=public.crm_current_staff_id() and u.removed is not distinct from new
  ) then return new; end if;
  raise exception 'Choose an exact day before entering a time' using errcode='23514';
end $$;
revoke all on function crm_private.guard_function_time() from public, anon, authenticated, service_role;
create trigger crm_guard_function_time before insert or update on public.crm_functions
  for each row when (new.event_date is null and (new.start_time is not null or new.end_time is not null))
  execute function crm_private.guard_function_time();

-- Retain actor checks, request hashes and receipt recovery before any new writes.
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

  insert into public.crm_functions(event_id,position,name,event_date,event_month,start_time,end_time,guest_count,notes)
    select target,ordinality,value->>'name',(value->>'event_date')::date,value->>'event_month',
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
    insert into public.crm_functions(event_id,position,name,event_date,event_month,start_time,end_time,guest_count,notes)
      select target,position_offset+ordinality,value->>'name',(value->>'event_date')::date,value->>'event_month',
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

-- Older clients omit event_month. Keep the existing answer on unrelated
-- edits. The check constraint rejects an incompatible replacement.

create or replace function crm_private.change_function_schedule(target uuid, expected_revision integer,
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
      insert into public.crm_functions(event_id,position,name,event_date,event_month,start_time,end_time,guest_count,notes)
        select target, coalesce(max(position),0)+1, item.name,item.event_date,item.event_month,item.start_time,
               item.end_time,item.guest_count,item.notes from public.crm_functions where event_id=target
        returning * into changed;
    when 'edit' then
      activity := 'function_edited';
      update public.crm_functions set name=item.name,event_date=item.event_date,
        event_month=case when fields ? 'event_month' then item.event_month else event_month end,
        start_time=item.start_time,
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
      -- Keep the locked snapshot available to the legacy time guard during insert.
      select (removed).* into item from crm_private.function_undo
        where event_id=target and revision=expected_revision and actor=staff
          and (removed).id=selected and expires_at>clock_timestamp() for update;
      if found then
        insert into public.crm_functions select (item).* returning * into changed;
        delete from crm_private.function_undo where event_id=target;
      end if;
    else raise exception 'Invalid operation' using errcode='22023';
  end case;
  if changed.id is null then raise exception 'Reload event' using errcode='CR003'; end if;
  insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
    values(target,staff,activity,jsonb_build_object('revision',next_revision,'function_id',changed.id,'name',changed.name));
  return next_revision;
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
        event_month=case when item ? 'event_month' then item->>'event_month' else event_month end,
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

create or replace function crm_private.guard_booking_schedule() returns trigger
language plpgsql set search_path = '' as $$
declare
  target uuid;
  selected uuid;
begin
  if tg_table_name='crm_function_choices' then
    selected := case when tg_op='DELETE' then old.function_id else new.function_id end;
    if tg_op='UPDATE' and new.venues @> old.venues and new.venues <@ old.venues then return new; end if;
    if tg_op='INSERT' and cardinality(new.venues)=0 then return new; end if;
  else
    target := case when tg_op='DELETE' then old.event_id else new.event_id end;
    if tg_op='INSERT' then
      if exists(select from public.crm_events where id=target and stage='converted') then
        raise exception 'Reopen before adding functions' using errcode='23514';
      end if;
      return new;
    end if;
    selected := old.id;
    if tg_op='UPDATE' and (new.name,new.event_date,new.event_month,new.start_time,new.end_time)
      is not distinct from (old.name,old.event_date,old.event_month,old.start_time,old.end_time) then return new; end if;
  end if;
  if exists(select from crm_private.booking_coverage where function_id=selected and retired_at is null)
    then raise exception 'Function linked to Booking' using errcode='23514'; end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;

-- Keep old match snapshots stable when there is no month-only answer.
create or replace function crm_private.inquiry_matches(contacts jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  review jsonb;
begin
  perform crm_private.require_active(public.crm_current_staff_id());
  with people as (
    select id, full_name as name, phone_e164 as phone
    from public.crm_people where phone_e164 in (
      select value->>'phone' from jsonb_array_elements(contacts)
    )
  ), links as (
    select c.event_id, jsonb_agg(jsonb_build_object(
      'id',p.id, 'relationship',c.relationship) order by p.id) as people
    from people p join public.crm_event_contacts c on c.person_id=p.id
    group by c.event_id
  ), events as (
    select e.id, e.revision, e.stage,
      case when e.quote_needs_review then 'unresolved'
           when e.current_quote_version_id is not null then 'current'
           else 'empty' end as quote_state,
      owner.display_name as owner, p.full_name as "primary", l.people,
      (select jsonb_agg(jsonb_build_object('name',f.name,'date',f.event_date,'venues',
        crm_private.function_venue_names(f.id))
        || case when f.event_month is null then '{}'::jsonb else jsonb_build_object('month',f.event_month) end
        order by f.position) from public.crm_functions f where f.event_id=e.id) as functions
    from links l join public.crm_events e on e.id=l.event_id
    join public.crm_staff owner on owner.id=e.owner_staff_id
    join public.crm_event_contacts c on c.event_id=e.id and c.is_primary
    join public.crm_people p on p.id=c.person_id
  )
  select jsonb_build_object(
    'people',coalesce((select jsonb_agg(p order by p.id) from people p),'[]'),
    'events',coalesce((select jsonb_agg(e order by e.id) from events e),'[]')
  ) into review;
  return review || jsonb_build_object('snapshot',
    encode(sha256(convert_to(jsonb_build_array(contacts,review)::text,'UTF8')),'hex'));
end $$;
