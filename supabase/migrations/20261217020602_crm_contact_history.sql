-- Snapshot identity at the time of each change. Later corrections on a
-- remaining event must not change the identity recorded for a former member.
-- The compatibility section endpoint may only correct the current primary.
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
      insert into public.crm_event_contacts(event_id,person_id,is_primary,relationship,responsibilities)
        values(target,person.id,false,command->>'relationship',command->>'responsibilities')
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
        relationship=command->>'relationship', responsibilities=command->>'responsibilities',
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
revoke all on function crm_private.change_contact(jsonb) from public, anon, authenticated, service_role;
