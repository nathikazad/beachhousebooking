-- Ordinary open events can have zero reminders. Reopening is still a
-- reviewed operation with an owner and a new assignment.
create or replace function crm_private.check_event() returns trigger
language plpgsql set search_path = '' as $$
declare
  target uuid;
  inquiry public.crm_events;
begin
  if tg_table_name='crm_events' then target := new.id;
  else
    if tg_op='UPDATE' and new.event_id <> old.event_id then
      raise exception 'Cannot move an event child' using errcode='23514';
    end if;
    target := old.event_id;
  end if;
  select * into inquiry from public.crm_events where id=target for no key update;
  if not found then return null; end if;
  if not exists (select from public.crm_event_contacts where event_id=target and is_primary)
    or not exists (select from public.crm_functions where event_id=target)
  then raise exception 'Primary contact and function required' using errcode='23514'; end if;
  if inquiry.stage in ('new_inquiry','quote_sent') then
    perform crm_private.require_active(inquiry.owner_staff_id);
    if tg_table_name='crm_events' and tg_op='UPDATE' then
      if old.stage in ('lost','converted') and not exists (select from public.crm_follow_ups where event_id=target and completed_at is null and deleted_at is null)
      then raise exception 'Reopen requires an assignment' using errcode='23514'; end if;
    end if;
  end if;
  return null;
end $$;


-- Keep structured fields for reopen and historical contact transfers.
-- A deleted reminder is neither a completion nor work retired by a stage change.
alter table public.crm_follow_ups
  alter column action drop not null, alter column recipient_contact_id drop not null,
  add column task text,
  add column deleted_at timestamptz,
  add column deleted_by uuid references public.crm_staff,
  add constraint crm_reminder_deletion check (
    (deleted_at is null) = (deleted_by is null) and (deleted_at is null or completed_at is null)),
  drop column linked_recipient_id;
alter table public.crm_follow_ups
  add column linked_recipient_id uuid generated always as
    (case when completed_at is null and deleted_at is null then recipient_contact_id end) stored,
  add foreign key(event_id,linked_recipient_id) references public.crm_event_contacts(event_id,id);
drop index public.crm_today;
create index crm_today on public.crm_follow_ups(assignee_staff_id,due_at,id)
  where completed_at is null and deleted_at is null;
create index crm_completed_today on public.crm_follow_ups(assignee_staff_id,completed_at)
  where completed_at is not null and not closed_by_event;

create function crm_private.legacy_task(action text, note text) returns text
language sql immutable set search_path = '' as $$
  with source as (
    select case action when 'call' then 'Call' when 'send_quote' then 'Send quote'
      when 'visit' then 'Visit' else 'Other' end as label, nullif(btrim(note),'') as body
  )
  select case when body is null then label
    when action='other' or lower(body)=lower(label) or lower(body) like lower(label)||' %' then body
    else label||' · '||body end from source
$$;
revoke all on function crm_private.legacy_task(text,text) from public,anon,authenticated,service_role;

update public.crm_follow_ups set task=crm_private.legacy_task(action,note);
set constraints all immediate;
alter table public.crm_follow_ups alter column task set not null,
  add constraint crm_reminder_task check (task ~ '[^[:space:]]');
set constraints all deferred;

create or replace function crm_private.guard_deactivation() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select from public.crm_events where owner_staff_id=old.id and stage in ('new_inquiry','quote_sent'))
    or exists (select from public.crm_follow_ups where assignee_staff_id=old.id and completed_at is null and deleted_at is null)
  then raise exception 'Reassign outstanding work first' using errcode='23514'; end if;
  return new;
end $$;

create or replace function crm_private.close_event_work() returns trigger
language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  retired uuid[];
begin
  with closed as (
    update public.crm_follow_ups
      set completed_at=clock_timestamp(), completed_by=actor, closed_by_event=true
      where event_id=new.id and completed_at is null and deleted_at is null returning id
  ) select array_agg(id order by id) into retired from closed;
  if retired is not null then
    insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
      values(new.id,actor,'follow_ups_closed',jsonb_build_object(
        'follow_up_ids',retired,'stage',new.stage,'revision',new.revision));
  end if;
  return new;
end $$;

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

create or replace function crm_private.add_follow_up(target uuid, recipient uuid, item jsonb, actor uuid)
returns uuid language plpgsql set search_path = '' as $$
declare result uuid;
begin
  if recipient is null or item->>'action' is null or item->>'due_at' !~ '(Z|[+-][0-9]{2}:[0-9]{2})$' then
    raise exception 'Reminder requires a time zone' using errcode='22023';
  end if;
  insert into public.crm_follow_ups(event_id,recipient_contact_id,assignee_staff_id,action,due_at,note,created_by,task)
  values(target,recipient,crm_private.require_active((item->>'assignee_staff_id')::uuid),
    item->>'action',(item->>'due_at')::timestamptz,item->>'note',actor,crm_private.legacy_task(item->>'action',item->>'note'))
  returning id into result;
  return result;
end $$;

create or replace function crm_private.snapshot_follow_up_activity() returns trigger
language plpgsql set search_path = '' as $$
declare
  snapshots jsonb;
begin
  select jsonb_object_agg(ref.key, jsonb_build_object(
    'task', f.task, 'action', f.action, 'due_at', f.due_at, 'assignee_staff_id', f.assignee_staff_id,
    'recipient_name', p.full_name
  )) into snapshots
  from (values ('work', (new.details->>'follow_up_id')::uuid),
               ('next', (new.details->>'next_id')::uuid)) ref(key, id)
  join public.crm_follow_ups f on f.id=ref.id and f.event_id=new.event_id
  left join public.crm_event_contacts c on c.id=f.recipient_contact_id and c.event_id=f.event_id
  left join public.crm_people p on p.id=c.person_id;
  new.details := new.details || coalesce(snapshots, '{}'::jsonb);
  return new;
end $$;

drop function crm_private.complete_follow_up(uuid,uuid,jsonb);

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
