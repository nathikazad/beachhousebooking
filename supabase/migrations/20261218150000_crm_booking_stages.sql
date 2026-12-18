-- stage holds the last sales decision. Booking can mask it without overwriting
-- it. The private coverage table still owns the links and their verification.
alter table public.crm_events
  add column booking_stage text,
  add column fully_confirmed boolean not null default false,
  add column booking_review boolean not null default false,
  add column held_count integer not null default 0,
  add column confirmed_count integer not null default 0,
  add column legacy_review boolean not null default false,
  add column manual_stage_unknown boolean not null default false,
  add constraint crm_booking_counts check (
    held_count >= 0 and confirmed_count >= 0
    and booking_stage is not distinct from case when confirmed_count>0 then 'confirmed'
      when held_count>0 then 'pre_confirmed' end
    and (not fully_confirmed or (confirmed_count>0 and held_count=0))
  );

alter table crm_private.booking_coverage add column last_status text
  check (last_status in ('preconfirmed','confirmed'));
alter table public.crm_event_history alter column actor_staff_id drop not null,
  add constraint crm_history_actor check (actor_staff_id is not null or
    kind in ('stage_changed','booking_coverage_ended','booking_status_changed','follow_ups_closed','visits_closed'));

drop trigger crm_close_event_work on public.crm_events;
drop trigger crm_close_appointments on public.crm_events;

-- Previously closed owners can be inactive. Preserve their identity and flag
-- the event for reassignment instead of failing a populated upgrade.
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
  if inquiry.stage <> 'lost' and not inquiry.fully_confirmed then
    if inquiry.legacy_review and not exists(select from public.crm_staff where id=inquiry.owner_staff_id and active)
      then return null; end if;
    perform crm_private.require_active(inquiry.owner_staff_id);
  end if;
  return null;
end $$;

-- A missing Booking is not a cancellation. Only retire a link with positive
-- evidence from both the latest snapshot and the occupancy ledger.
with retired as (
update crm_private.booking_coverage c set retired_at=clock_timestamp()
from public.bookings b
where b.id=c.booking_id and c.retired_at is null and b.status in ('inquiry','quotation','cancelled')
  and lower(b.json[array_upper(b.json,1)]->>'status')=b.status::text
  and b.json[array_upper(b.json,1)]#>>'{client,name}'=b.client_name
  and b.json[array_upper(b.json,1)]#>>'{client,phone}'=b.client_phone_number
  and not exists (select from public.booking_occupancies o where o.booking_id=b.id)
returning c.event_id,c.booking_id,c.function_id,b.status
)
insert into public.crm_event_history(event_id,kind,details)
select r.event_id,'booking_coverage_ended',jsonb_build_object(
  'source','migration','booking_id',r.booking_id::text,'status',r.status,
  'function_ids',jsonb_agg(r.function_id order by r.function_id))
from retired r group by r.event_id,r.booking_id,r.status;

-- Compare the complete current snapshot with the occupancy ledger. An
-- unreadable legacy timestamp leaves the link pending staff verification.
create function pg_temp.crm_inventory_matches(target bigint, snapshot jsonb) returns boolean
language plpgsql stable set search_path = '' as $$
declare matches boolean;
begin
  with periods as (
    select item from jsonb_array_elements(case when snapshot->>'bookingType'='Stay'
      then jsonb_build_array(snapshot) when snapshot->>'bookingType'='Event'
      then snapshot->'events' else '[]'::jsonb end) item
    where item->>'markForDeletion' is distinct from 'true'
  ), expected as (
    select replace(lower(property),' ','') as venue, (item->>'startDateTime')::timestamptz as starts_at,
      (item->>'endDateTime')::timestamptz as ends_at
    from periods left join lateral jsonb_array_elements_text(item->'properties') p(property) on true
    where item->>'startDateTime' ~* '(Z|[+-][0-9]{2}:?[0-9]{2})$'
      and item->>'endDateTime' ~* '(Z|[+-][0-9]{2}:?[0-9]{2})$'
  ), actual as (
    select property::text,starts_at,ends_at from public.booking_occupancies where booking_id=target
  )
  select not exists((table expected except all table actual) union all
    (table actual except all table expected)) into matches;
  return matches;
exception when data_exception then return false;
end $$;

-- Conservative first pass. Verify each mapped function separately against
-- the current client, day, times and occupied properties. The normal staff
-- refresh rechecks full period snapshots before it can retire any work.
with evidence as (
  select c.booking_id,c.function_id,b.status::text as status
  from crm_private.booking_coverage c
  join public.bookings b on b.id=c.booking_id
  join public.crm_functions f on f.id=c.function_id
  left join public.crm_function_choices v on v.function_id=f.id
  cross join lateral (select b.json[array_upper(b.json,1)] as snapshot) s
  where c.retired_at is null and b.status in ('preconfirmed','confirmed')
    and pg_temp.crm_inventory_matches(b.id,s.snapshot)
    and lower(s.snapshot->>'status')=b.status::text
    and s.snapshot#>>'{client,name}'=b.client_name and s.snapshot#>>'{client,phone}'=b.client_phone_number
    and exists (
      select from public.crm_event_contacts ec join public.crm_people p on p.id=ec.person_id
      where ec.event_id=c.event_id and lower(btrim(p.full_name))=lower(btrim(b.client_name))
      and p.phone_e164 in (b.client_phone_number,'+91'||b.client_phone_number)
    )
    and not exists (select from public.booking_occupancies o where o.booking_id=b.id and o.status<>b.status)
    and not exists (
      select from public.booking_occupancies own join public.booking_occupancies other
        on other.booking_id<>own.booking_id and other.property=own.property
        and other.status in ('preconfirmed','confirmed')
        and tstzrange(other.starts_at,other.ends_at,'[)') && tstzrange(own.starts_at,own.ends_at,'[)')
      where own.booking_id=b.id
    )
    and exists (
      select from public.booking_occupancies o where o.booking_id=b.id and o.status=b.status
        and o.starts_at < ((f.event_date+coalesce(f.end_time,time '24:00')
          + case when f.end_time<f.start_time then interval '1 day' else interval '0' end) at time zone 'Asia/Kolkata')
        and o.ends_at > ((f.event_date+coalesce(f.start_time,time '00:00')) at time zone 'Asia/Kolkata')
        and (f.start_time is null or o.starts_at <= ((f.event_date+f.start_time) at time zone 'Asia/Kolkata'))
        and (f.end_time is null or o.ends_at >= ((f.event_date+f.end_time
          + case when f.end_time<f.start_time then interval '1 day' else interval '0' end) at time zone 'Asia/Kolkata'))
      group by o.event_key,o.starts_at,o.ends_at
      having array_agg(o.property::text) @> array(select replace(lower(venue),' ','') from unnest(v.venues) venue)
    )
)
update crm_private.booking_coverage c set last_status=e.status from evidence e
where c.function_id=e.function_id and c.booking_id=e.booking_id;

drop function pg_temp.crm_inventory_matches(bigint,jsonb);

with audit as (
  select e.id,e.stage as prior,staff.active,
    case when e.stage <> 'converted' then e.stage else coalesce(
      (select h.details->>'previous_stage' from public.crm_event_history h
       where h.event_id=e.id and h.kind='stage_changed' and h.details->>'stage'='converted'
       and h.details->>'previous_stage' in ('new_inquiry','quote_sent')
       order by h.occurred_at desc,h.id desc limit 1),
      (select r.previous_stage from crm_private.booking_references r
       where r.event_id=e.id order by r.revision desc limit 1)) end as manual,
    count(*) filter(where coalesce(c.last_status,r.verified_status)='preconfirmed') as held,
    count(*) filter(where coalesce(c.last_status,r.verified_status)='confirmed') as confirmed,
    count(c.function_id) filter(where c.last_status is null)>0 as uncertain,
    jsonb_agg(jsonb_build_object('booking_id',c.booking_id::text,'function_id',c.function_id,
      'status',c.last_status) order by c.function_id) filter(where c.function_id is not null) as links
  from public.crm_events e join public.crm_staff staff on staff.id=e.owner_staff_id
  left join crm_private.booking_coverage c on c.event_id=e.id and c.retired_at is null
  left join crm_private.booking_references r on r.booking_id=c.booking_id
  where e.stage='converted' or c.function_id is not null
  group by e.id,staff.active
), changed as (
  update public.crm_events e set stage=coalesce(a.manual,'new_inquiry'),
    booking_stage=case when a.confirmed>0 then 'confirmed' when a.held>0 then 'pre_confirmed' end,
    held_count=a.held, confirmed_count=a.confirmed,
    manual_stage_unknown=a.manual is null,
    legacy_review=not a.active or a.manual is null or a.prior='lost' or
      (a.prior='converted' and (a.links is null or
        exists(select from public.crm_follow_ups where event_id=e.id and closed_by_event) or
        exists(select from public.crm_visit_appointments where event_id=e.id and closed_by_event))),
    booking_review=a.uncertain or a.prior='lost',
    fully_confirmed=a.prior='converted' and not a.uncertain and a.confirmed>0 and
      a.confirmed=(select count(*) from public.crm_functions where event_id=e.id),
    revision=e.revision+1
  from audit a where e.id=a.id
  returning e.id,e.stage,e.booking_stage,e.revision,a.prior,a.links,e.manual_stage_unknown
)
insert into public.crm_event_history(event_id,kind,details)
select id,'stage_changed',jsonb_build_object('source','migration','revision',revision,
  'previous_stage',prior,'stage',coalesce(booking_stage,case when not manual_stage_unknown then stage end),
  'bookings',links)
from changed where prior is distinct from coalesce(booking_stage,stage);

set constraints all immediate;
alter table public.crm_events drop constraint crm_events_stage_check,
  add constraint crm_events_stage_check check (stage in ('new_inquiry','quote_sent','lost'));
set constraints all deferred;

-- A manual stage change must never strand an active or unverifiable link,
-- including on an older client whose request predates reconciliation.
create function crm_private.guard_stage() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (old.stage <> new.stage or (old.manual_stage_unknown and not new.manual_stage_unknown))
    and (old.booking_stage is not null or old.booking_review
    or new.booking_stage is not null or exists (
      select from crm_private.booking_coverage where event_id=old.id and retired_at is null
    )) then raise exception 'Check Booking before changing stage' using errcode='CR003'; end if;
  if new.fully_confirmed and not old.fully_confirmed and
    (new.confirmed_count<>(select count(*) from public.crm_functions where event_id=new.id)
    or new.confirmed_count<>(select count(*) from crm_private.booking_coverage c
      join public.bookings b on b.id=c.booking_id
      where c.event_id=new.id and c.retired_at is null and b.status='confirmed'))
  then raise exception 'Check all confirmations' using errcode='CR003'; end if;
  if old.stage<>new.stage then new.manual_stage_unknown:=false; end if;
  if old.fully_confirmed and not new.fully_confirmed and not exists (
    select from public.crm_staff where id=new.owner_staff_id and active for share
  ) then new.legacy_review:=true; end if;
  return new;
end $$;
revoke all on function crm_private.guard_stage() from public,anon,authenticated,service_role;
create trigger crm_guard_stage before update of stage,fully_confirmed on public.crm_events
  for each row execute function crm_private.guard_stage();

-- An owner can leave after their final event closes. If Booking later
-- reopens that inquiry, retain its owner and flag it for reassignment.
create or replace function crm_private.guard_deactivation() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select from public.crm_events where owner_staff_id=old.id and stage<>'lost' and not fully_confirmed)
    or exists (select from public.crm_follow_ups where assignee_staff_id=old.id and completed_at is null and deleted_at is null)
  then raise exception 'Reassign outstanding work first' using errcode='23514'; end if;
  return new;
end $$;

-- The event lock serializes this with closure. Also cover reopen/restore
-- writes, rather than relying on the screen to disable the control.
create function crm_private.guard_outstanding_work() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform 1 from public.crm_events where id=new.event_id and not fully_confirmed and stage<>'lost' for no key update;
  if not found then raise exception 'Closed event' using errcode='CR003'; end if;
  return new;
end $$;
revoke all on function crm_private.guard_outstanding_work() from public,anon,authenticated,service_role;
create trigger crm_guard_outstanding_reminder before insert or update on public.crm_follow_ups
  for each row when (new.completed_at is null and new.deleted_at is null)
  execute function crm_private.guard_outstanding_work();
create trigger crm_guard_outstanding_visit before insert or update on public.crm_visit_appointments
  for each row when (new.completed_visit_id is null and not new.closed_by_event and new.deleted_at is null)
  execute function crm_private.guard_outstanding_work();
-- An automatic closure is not a call completed by the reader.
alter table public.crm_follow_ups drop constraint crm_follow_ups_check,
  add constraint crm_follow_ups_check check (closed_by_event or (completed_by is null) = (completed_at is null));
create or replace function crm_private.close_event_work() returns trigger
language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  automatic boolean := new.fully_confirmed and current_setting('crm.booking_closure',true) = new.id::text;
  retired uuid[];
begin
  with closed as (
    update public.crm_follow_ups
      set completed_at=clock_timestamp(), completed_by=case when automatic then null else actor end, closed_by_event=true
      where event_id=new.id and completed_at is null and deleted_at is null returning id
  ) select array_agg(id order by id) into retired from closed;
  if retired is not null then
    insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
      values(new.id,case when automatic then null else actor end,'follow_ups_closed',jsonb_build_object(
        'source',case when automatic then 'booking' else 'crm' end,
        'follow_up_ids',retired,'stage',coalesce(new.booking_stage,new.stage),'revision',new.revision));
  end if;
  return new;
end $$;
create or replace function crm_private.close_appointments() returns trigger
language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  automatic boolean := new.fully_confirmed and current_setting('crm.booking_closure',true) = new.id::text;
  retired uuid[];
begin
  with closed as (
    update public.crm_visit_appointments set closed_by_event=true
      where event_id=new.id and completed_visit_id is null and not closed_by_event and deleted_at is null
      returning id
  ) select array_agg(id order by id) into retired from closed;
  if retired is not null then
    insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
      values(new.id,case when automatic then null else actor end,'visits_closed',jsonb_build_object(
        'source',case when automatic then 'booking' else 'crm' end,
        'appointment_ids',retired,'stage',coalesce(new.booking_stage,new.stage),'revision',new.revision));
  end if;
  return new;
end $$;
create trigger crm_close_event_work after update of stage,fully_confirmed on public.crm_events
  for each row when (old.stage<>'lost' and not old.fully_confirmed and (new.stage='lost' or new.fully_confirmed))
  execute function crm_private.close_event_work();
create trigger crm_close_appointments after update of stage,fully_confirmed on public.crm_events
  for each row when (old.stage<>'lost' and not old.fully_confirmed and (new.stage='lost' or new.fully_confirmed))
  execute function crm_private.close_appointments();

-- A sales label alone carries no offer or price. Reopening never revives
-- old work. An inactive owner requires explicit self-assignment.
create function crm_private.set_open_stage(target uuid, expected integer, destination text, request uuid,
  assign_to_me boolean default false)
returns table(id uuid,replayed boolean) language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  inquiry public.crm_events;
  receipt public.crm_event_history;
  loss uuid;
  owner_id uuid;
begin
  if destination is null or destination not in ('new_inquiry','quote_sent') or request is null or expected is null or assign_to_me is null
    then raise exception 'Invalid stage' using errcode='22023'; end if;
  select * into inquiry from public.crm_events e where e.id=target for no key update;
  if not found then raise exception 'Missing event' using errcode='CR003'; end if;
  select * into receipt from public.crm_event_history h
    where h.event_id=target and h.actor_staff_id=actor and h.kind in ('stage_changed','inquiry_reopened')
      and h.details->>'request_id'=request::text;
  if found then
    if receipt.details->>'stage' is distinct from destination
      or coalesce((receipt.details->>'assign_to_me')::boolean,false)<>assign_to_me
      or receipt.details->>'revision' is distinct from (expected+1)::text
      then raise exception 'Changed retry' using errcode='CR002'; end if;
    return query select receipt.id,true;
    return;
  end if;
  if inquiry.revision<>expected or (inquiry.stage=destination and not inquiry.manual_stage_unknown)
    or inquiry.booking_stage is not null or inquiry.booking_review
    or exists(select from crm_private.booking_coverage c where c.event_id=target and c.retired_at is null)
    then raise exception 'Reload event' using errcode='CR003'; end if;
  if inquiry.stage='lost' then
    select h.id into loss from public.crm_event_history h where h.event_id=target
      and h.kind in ('quote_declined','inquiry_declined','no_response') and h.details->>'stage'='lost'
      order by (h.details->>'revision')::integer desc nulls last limit 1;
    if not found then raise exception 'Missing loss record' using errcode='CR003'; end if;
  end if;
  if assign_to_me then
    if inquiry.stage<>'lost' then raise exception 'Not a reopening' using errcode='CR003'; end if;
    perform 1 from public.crm_staff where crm_staff.id=inquiry.owner_staff_id and not active for share;
    if not found then raise exception 'Owner changed' using errcode='CR003'; end if;
    owner_id := actor;
  else
    owner_id := crm_private.require_active(inquiry.owner_staff_id);
  end if;
  update public.crm_events e set stage=destination,manual_stage_unknown=false,owner_staff_id=owner_id,
    revision=e.revision+1,updated_by=actor,updated_at=clock_timestamp()
    where e.id=target;
  return query
    insert into public.crm_event_history as h(event_id,actor_staff_id,kind,details)
      values(target,actor,case when loss is null then 'stage_changed' else 'inquiry_reopened' end,
        jsonb_build_object('stage',destination,'previous_stage',case when not inquiry.manual_stage_unknown then inquiry.stage end,
          'source','manual','assign_to_me',assign_to_me,'previous_owner_staff_id',inquiry.owner_staff_id,
          'revision',expected+1,'request_id',request,'loss_id',loss,'owner_staff_id',owner_id))
      returning h.id,false;
end $$;
revoke all on function crm_private.set_open_stage(uuid,integer,text,uuid,boolean) from public,anon,authenticated,service_role;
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
      if exists(select from public.crm_events where id=target and fully_confirmed) then
        raise exception 'Check confirmations before adding functions' using errcode='23514';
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
    select e.id, e.revision, coalesce(e.booking_stage,e.stage) as stage,e.fully_confirmed,
      e.manual_stage_unknown,e.booking_review,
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
    'events',coalesce((select jsonb_agg(
      (to_jsonb(e)-'manual_stage_unknown'-'booking_review')
      || case when e.manual_stage_unknown then '{"manual_stage_unknown":true}'::jsonb else '{}'::jsonb end
      || case when e.booking_review then '{"booking_review":true}'::jsonb else '{}'::jsonb end
      order by e.id) from events e),'[]')
  ) into review;
  return review || jsonb_build_object('snapshot',
    encode(sha256(convert_to(jsonb_build_array(contacts,review)::text,'UTF8')),'hex'));
end $$;

-- Keep the existing revision checks and replay handling. A fully booked
-- inquiry no longer accepts assignments, appointments or appended inquiries.

create or replace function crm_private.change_owner(target uuid, expected integer, destination uuid, submission uuid)
returns integer language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  inquiry public.crm_events;
  receipt crm_private.owner_receipts;
  saved integer;
begin
  select * into inquiry from public.crm_events where id=target for no key update;
  if not found then raise exception 'Reload event' using errcode='CR003'; end if;

  select * into receipt from crm_private.owner_receipts
    where event_id=target and actor_id=actor and request_id=submission;
  if found then
    if receipt.expected_revision is distinct from expected or receipt.owner_id is distinct from destination then
      raise exception 'Changed retry' using errcode='CR002';
    end if;
    return receipt.revision;
  end if;
  if inquiry.revision is distinct from expected or inquiry.fully_confirmed or inquiry.stage='lost' then
    raise exception 'Reload event' using errcode='CR003';
  end if;

  saved := inquiry.revision;
  if inquiry.owner_staff_id is distinct from destination then
    update public.crm_events set owner_staff_id=crm_private.require_active(destination),
      updated_at=clock_timestamp(), updated_by=actor, revision=revision+1
      where id=target returning revision into saved;
    insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
      values(target,actor,'owner_changed',jsonb_build_object('previous_owner_staff_id',inquiry.owner_staff_id,
        'owner_staff_id',destination,'revision',saved));
  end if;
  insert into crm_private.owner_receipts(event_id,actor_id,request_id,expected_revision,owner_id,revision)
    values(target,actor,submission,expected,destination,saved);
  return saved;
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
    where id=target and revision=expected_revision and not fully_confirmed and stage<>'lost'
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
  if inquiry.fully_confirmed or inquiry.stage='lost'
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
    select * into previous from public.crm_follow_ups where id=work and event_id=target for update;
    if not found or (previous.completed_at is not null) <> (operation='reopen')
       or (previous.deleted_at is not null) <> (operation='restore')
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
      when 'reopen' then
        -- Stage changes close the remaining work; only a mistaken check reopens.
        -- Older structured work must still name a contact on this event.
        if previous.closed_by_event or (previous.recipient_contact_id is not null and not exists (
             select 1 from public.crm_event_contacts c where c.id=previous.recipient_contact_id and c.event_id=target))
        then raise exception 'Reload reminder' using errcode='CR003'; end if;
        perform crm_private.require_active(previous.assignee_staff_id);
        update public.crm_follow_ups set completed_by=null,completed_at=null
          where id=work returning * into current_work;
        activity := 'follow_up_reopened';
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

create or replace function crm_private.change_appointment(command jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  target uuid := (command->>'event_id')::uuid;
  submission uuid := (command->>'request_id')::uuid;
  operation text := command->>'operation';
  digest bytea := sha256(convert_to(command::text,'UTF8'));
  receipt crm_private.appointment_receipts;
  inquiry public.crm_events;
  plan public.crm_visit_appointments;
  instant text;
  at_time timestamptz;
  previous_time timestamptz;
  actual jsonb;
begin
  select * into inquiry from public.crm_events where id=target for no key update;
  if not found then raise exception 'Missing event' using errcode='CR003'; end if;
  select * into receipt from crm_private.appointment_receipts
    where actor_id=actor and request_id=submission;
  if found then
    if receipt.fingerprint <> digest then
      raise exception 'Submission changed' using errcode='CR002';
    end if;
    return jsonb_build_object('appointment_id',receipt.appointment_id,'replayed',true);
  end if;
  if inquiry.fully_confirmed or inquiry.stage='lost' then
    raise exception 'Closed event' using errcode='CR003';
  end if;
  if operation is null or operation not in ('schedule','edit','complete','delete') then
    raise exception 'Unknown operation' using errcode='22023';
  end if;
  if operation <> 'schedule' then
    select * into plan from public.crm_visit_appointments
      where id=(command->>'appointment_id')::uuid and event_id=target
        and version=(command->>'version')::integer and completed_visit_id is null and not closed_by_event
        and deleted_at is null
      for update;
    if not found then raise exception 'Appointment changed' using errcode='CR003'; end if;
    previous_time := plan.scheduled_at;
  end if;

  -- Deleting a plan needs no time. Keep the row so receipts and history still resolve.
  if operation='delete' then
    if command - array['operation','event_id','request_id','appointment_id','version','note'] <> '{}'
      or command->'note' is distinct from 'null'::jsonb
    then raise exception 'Invalid delete' using errcode='22023'; end if;
    update public.crm_visit_appointments set deleted_at=clock_timestamp(),deleted_by=actor,version=version+1
      where id=plan.id returning * into plan;
    update public.crm_events set revision=revision+1,updated_by=actor,updated_at=clock_timestamp()
      where id=target returning * into inquiry;
    insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
      values(target,actor,'visit_plan_deleted',jsonb_build_object('appointment_id',plan.id,
        'scheduled_at',plan.scheduled_at,'note',plan.note,'revision',inquiry.revision));
    insert into crm_private.appointment_receipts(actor_id,request_id,fingerprint,appointment_id)
      values(actor,submission,digest,plan.id);
    return jsonb_build_object('appointment_id',plan.id,'replayed',false);
  end if;

  instant := case when operation='complete' then command->>'visited_at' else command->>'scheduled_at' end;
  if instant is null or instant !~ '(Z|[+-][0-9]{2}:[0-9]{2})$' then
    raise exception 'Time zone required' using errcode='22023';
  end if;
  at_time := instant::timestamptz;
  if not isfinite(at_time) or (at_time > clock_timestamp()) = (operation='complete') then
    raise exception 'Invalid visit time' using errcode='22023';
  end if;

  if operation='complete' then
    -- The event lock and receipt protect retries. A fresh internal key cannot
    -- collide with a caller-supplied key for an unrelated walk-in.
    actual := crm_private.record_visit(target,gen_random_uuid(),at_time,command->>'note','visit_completed');
    update public.crm_visit_appointments set completed_visit_id=(actual->>'visit_id')::uuid
      where id=plan.id;
  else
    if operation='schedule' then
      insert into public.crm_visit_appointments(event_id,scheduled_at,note,scheduled_by)
        values(target,at_time,command->>'note',actor) returning * into plan;
    else
      update public.crm_visit_appointments set scheduled_at=at_time,note=command->>'note',
        scheduled_by=actor,version=version+1 where id=plan.id returning * into plan;
    end if;
    update public.crm_events set revision=revision+1,updated_by=actor,updated_at=clock_timestamp()
      where id=target returning * into inquiry;
    insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
      values(target,actor,case when operation='schedule' then 'visit_scheduled' else 'visit_rescheduled' end,
        jsonb_build_object('appointment_id',plan.id,'scheduled_at',plan.scheduled_at,
          'previous_scheduled_at',previous_time,'note',plan.note,'revision',inquiry.revision));
  end if;
  insert into crm_private.appointment_receipts(actor_id,request_id,fingerprint,appointment_id)
    values(actor,submission,digest,plan.id);
  return jsonb_build_object('appointment_id',plan.id,'replayed',false);
end $$;
