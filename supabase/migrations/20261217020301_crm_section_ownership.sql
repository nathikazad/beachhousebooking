-- One section replaces its own fields only. The server validates the complete
-- section and normalizes the phone before entering this private operation.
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
        relationship=item->>'relationship', responsibilities=item->>'responsibilities'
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

revoke all on function crm_private.edit_event_section(uuid,integer,jsonb)
  from public, anon, authenticated, service_role;
