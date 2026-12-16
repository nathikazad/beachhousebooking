-- Only called with resolved BH-31 contacts, inside the guarded intake transaction.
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
      insert into public.crm_event_contacts(event_id,person_id,is_primary,relationship,responsibilities)
        values(target,person,false,item->>'relationship',item->>'responsibilities') returning id into contact;
      added_contacts := array_append(added_contacts,contact);
    else
      contact := linked.id;
      -- A repeat inquiry is evidence of what was said, not a role edit.
      if (item->>'relationship' is not null and item->>'relationship' is distinct from linked.relationship)
        or (item->>'responsibilities' is not null and item->>'responsibilities' is distinct from linked.responsibilities)
      then
        reported_roles := reported_roles || jsonb_strip_nulls(jsonb_build_object(
          'contact_id',contact, 'relationship',item->>'relationship',
          'responsibilities',item->>'responsibilities'));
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
revoke all on function crm_private.add_inquiry(uuid,integer,jsonb)
  from public, anon, authenticated, service_role;
