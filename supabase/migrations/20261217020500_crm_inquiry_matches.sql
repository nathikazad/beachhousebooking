-- The same submission must not both add to an event and create another.
-- Keep the original command hash even when its contacts resolve to existing IDs.
create table crm_private.inquiry_submissions (
  actor_id uuid not null references public.crm_staff,
  request_id uuid not null,
  fingerprint bytea not null,
  event_id uuid not null references public.crm_events,
  primary key (actor_id, request_id)
);
alter table crm_private.inquiry_submissions enable row level security;
revoke all on crm_private.inquiry_submissions from public, anon, authenticated, service_role;

-- One snapshot for every supplied number, including people with no current
-- event. A person can occur on several events and an event can match several
-- people. Stable ordering makes the same review comparable at save time.
create function crm_private.inquiry_matches(contacts jsonb)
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
    select e.id, e.revision, e.stage, owner.display_name as owner, p.full_name as "primary", l.people,
      (select jsonb_agg(jsonb_build_object('name',f.name,'date',f.event_date,'venues','[]'::jsonb)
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

-- Only called with resolved BH-31 contacts, inside the guarded intake transaction.
create function crm_private.add_inquiry(target uuid, expected_revision integer, payload jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  next_revision integer;
  item jsonb;
  person uuid;
  contact uuid;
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
    select id into contact from public.crm_event_contacts where event_id=target and person_id=person;
    if contact is null then
      insert into public.crm_event_contacts(event_id,person_id,is_primary,relationship,responsibilities)
        values(target,person,false,item->>'relationship',item->>'responsibilities') returning id into contact;
      added_contacts := array_append(added_contacts,contact);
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
      'follow_up_ids',reminders,'inquiry',payload - array['request_id','owner_staff_id','contacts','functions','follow_ups']
    ));
  return jsonb_build_object('event_id',target,'replayed',false);
end $$;
revoke all on function crm_private.inquiry_matches(jsonb), crm_private.add_inquiry(uuid,integer,jsonb)
  from public, anon, authenticated, service_role;
