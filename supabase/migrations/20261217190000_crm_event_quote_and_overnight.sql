-- BH-101. Run as one transaction, after pre_migration_crm_event_quote.sql.
-- Freeze the inventory before taking the recovery copy. Do not cascade drops.
lock table public.crm_events, public.crm_quote_versions, public.crm_quote_options,
  public.crm_stays, crm_private.function_undo, public.crm_event_history in access exclusive mode;

do $$
begin
  -- SQL strings in PL/pgSQL bodies are not always catalog dependencies.
  if exists (select from pg_proc where pronamespace in ('public'::regnamespace,'crm_private'::regnamespace)
    and prosrc ~* '(crm_stays|function_stays|stay_fields|insert_function_details|\.stays|crm_quote_options|option_id|crm_quote_versions|estimate_paise|current_quote_version_id)'
    and not (pronamespace='crm_private'::regnamespace and proname in
      ('change_function_with_choices','insert_function_details','write_function_stays','stay_fields',
       'append_quote','keep_estimate','edit_quote_pricing','add_inquiry_quotes','apply_inquiry_pricing','edit_pricing')))
    or exists (select from pg_depend d where d.refclassid='pg_class'::regclass
      and d.refobjid in ('public.crm_stays'::regclass,'public.crm_quote_options'::regclass)
      and d.classid='pg_rewrite'::regclass)
    or exists (select from pg_trigger where not tgisinternal
      and tgrelid in ('public.crm_stays'::regclass,'public.crm_quote_options'::regclass))
  then raise exception 'Review unexpected CRM dependencies before retiring storage' using errcode='CR101';
  end if;
end $$;

-- This copy has no API policy or user grants. Each entry can be rehydrated
-- with jsonb_populate_record against its original table shape. Capture only
-- the fields being reconciled for events and Undo. Sent records stay in place.
create table crm_private.bh101_recovery (
  source text not null,
  row_id uuid not null,
  position integer not null,
  payload jsonb not null,
  primary key (source,row_id,position)
);
revoke all on crm_private.bh101_recovery from public, anon, authenticated, service_role;
alter table crm_private.bh101_recovery enable row level security;

create temporary view bh101_originals as
  select 'stay'::text as source, s.function_id as row_id, s.position, to_jsonb(s) as payload
    from public.crm_stays s
  union all select 'undo',u.event_id,0,jsonb_build_object('event_id',u.event_id,
    'revision',u.revision,'function_id',(u.removed).id,'stays',u.stays)
    from crm_private.function_undo u where u.stays is not null
  union all select 'option',o.id,0,to_jsonb(o) from public.crm_quote_options o
  union all select 'version',v.id,0,to_jsonb(v) from public.crm_quote_versions v
  union all select 'event',e.id,0,jsonb_build_object('id',e.id,'estimate_paise',e.estimate_paise,
    'current_quote_version_id',e.current_quote_version_id,'budget_paise',e.budget_paise,
    'needs_review',e.current_quote_version_id is null and exists
      (select from public.crm_quote_options o where o.event_id=e.id))
    from public.crm_events e where e.estimate_paise is not null or exists
      (select from public.crm_quote_options o where o.event_id=e.id);

insert into crm_private.bh101_recovery select * from bh101_originals;
do $$
begin
  if exists (table bh101_originals except all table crm_private.bh101_recovery)
    or exists (table crm_private.bh101_recovery except all table bh101_originals)
  then raise exception 'CRM recovery verification failed'; end if;
end $$;
drop view bh101_originals;

-- Preserve the revision, Undo and Booking call contract. Reject requests
-- from an old function editor rather than acknowledging discarded details.
create or replace function crm_private.change_function_with_choices(
  target uuid, expected_revision integer, operation text, selected uuid, fields jsonb
) returns integer language plpgsql set search_path = '' as $$
begin
  if fields ? 'stays' then raise exception 'Reload function' using errcode='22023'; end if;
  return crm_private.change_function_services(target,expected_revision,operation,selected,fields);
end $$;
drop function crm_private.insert_function_details(uuid,jsonb);
drop function crm_private.write_function_stays(uuid,uuid,jsonb);
drop function crm_private.stay_fields(public.crm_stays);
alter table crm_private.function_undo drop column stays;
drop policy crm_staff_read on public.crm_stays;
revoke select on public.crm_stays from authenticated;
drop table public.crm_stays;

drop function crm_private.edit_quote_pricing(uuid,integer,jsonb);
drop function crm_private.add_inquiry_quotes(uuid,jsonb);
drop function crm_private.keep_estimate(uuid,uuid,bigint);
drop function crm_private.append_quote(uuid,jsonb,boolean);
drop function crm_private.edit_pricing(uuid,integer,bigint,bigint,text);
drop function crm_private.apply_inquiry_pricing(uuid,bigint,bigint,text);

-- An event owns a single history. The existing same-event, exact-amount FK
-- remains the only current pointer. Preserve every version UUID and keep the
-- immutability trigger enabled, including for formerly unselected offers.
alter table public.crm_quote_versions add constraint crm_quote_event
  foreign key (event_id) references public.crm_events;
alter table public.crm_quote_versions
  drop column option_id, drop column name, drop column version,
  add column other_terms text,
  alter column actor_staff_id drop not null,
  add column imported_estimate boolean not null default false,
  add constraint crm_quote_attribution check (imported_estimate = (actor_staff_id is null));
create index crm_quote_history on public.crm_quote_versions(event_id,created_at,id);
drop policy crm_staff_read on public.crm_quote_options;
revoke select on public.crm_quote_options from authenticated;
drop table public.crm_quote_options;

alter table public.crm_events add column quote_needs_review boolean not null default false;

-- A price without a selected version is not evidence for choosing among
-- historic terms. Retain distinct standalone amounts without inventing an
-- author. Only a plain estimate with no historical offers can become current.
with imported as (
  insert into public.crm_quote_versions(event_id,amount_paise,extras,imported_estimate)
  select e.id,e.estimate_paise,'[]',true from public.crm_events e
    where e.current_quote_version_id is null and e.estimate_paise is not null
      and not exists (select from public.crm_quote_versions v
        where v.event_id=e.id and v.amount_paise=e.estimate_paise)
  returning id,event_id
)
update public.crm_events e set
  quote_needs_review=(a.payload->>'needs_review')::boolean,
  current_quote_version_id=case when not (a.payload->>'needs_review')::boolean then i.id end,
  estimate_paise=case when not (a.payload->>'needs_review')::boolean then e.estimate_paise end
from crm_private.bh101_recovery a left join imported i on i.event_id=a.row_id
where a.source='event' and e.id=a.row_id and e.current_quote_version_id is null;

set constraints all immediate;
alter table public.crm_events drop constraint crm_current_quote_price,
  add constraint crm_current_quote_price check (
    (current_quote_version_id is null) = (estimate_paise is null)
    and (not quote_needs_review or current_quote_version_id is null)
  );

do $$
begin
  if (select count(*) from public.crm_quote_versions where not imported_estimate)
      <> (select count(*) from crm_private.bh101_recovery where source='version')
    or exists (
      select from crm_private.bh101_recovery a
      left join public.crm_quote_versions v on v.id=a.row_id
      where a.source='version' and (a.payload - array['name','option_id','version'])
        is distinct from (to_jsonb(v) - array['other_terms','imported_estimate'])
    ) or exists (
      select from crm_private.bh101_recovery a left join public.crm_events e on e.id=a.row_id
      where a.source='event' and (e.id is null
        or e.budget_paise is distinct from (a.payload->>'budget_paise')::bigint
        or e.quote_needs_review is distinct from (a.payload->>'needs_review')::boolean
        or (a.payload->>'current_quote_version_id' is not null and
          e.current_quote_version_id is distinct from (a.payload->>'current_quote_version_id')::uuid)
        or (not e.quote_needs_review and e.estimate_paise is distinct from (a.payload->>'estimate_paise')::bigint)
        or (a.payload->>'estimate_paise' is not null and not exists (
          select from public.crm_quote_versions v where v.event_id=e.id
            and v.amount_paise=(a.payload->>'estimate_paise')::bigint)))
    ) or exists (
      select from public.crm_event_history h where h.kind='quote_sent'
        and h.details#>>'{snapshot,version_id}' is not null and not exists (
          select from public.crm_quote_versions v where v.event_id=h.event_id
            and v.id=(h.details#>>'{snapshot,version_id}')::uuid)
    )
  then raise exception 'Quote reconciliation failed'; end if;
end $$;

-- The parent inquiry already holds the event lock and owns the revision.
-- Explicit edits supply a revision. Both paths use the same append operation
-- and can never derive a quote from the customer budget or a previous send.
create function crm_private.save_event_pricing(target uuid, expected_revision integer, payload jsonb)
returns integer language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  previous public.crm_events;
  current_terms public.crm_quote_versions;
  item jsonb := payload->'quote';
  budget bigint := (payload->>'budget_paise')::bigint;
  promise text := payload->>'next_promise';
  changed text[];
  saved uuid;
  price bigint;
  result integer;
  intake boolean := expected_revision is null;
begin
  select * into previous from public.crm_events where id=target for no key update;
  if not found or (intake and previous.updated_by<>actor)
    or (not intake and previous.revision<>expected_revision)
  then raise exception 'Reload event' using errcode='CR003'; end if;
  if jsonb_typeof(payload) is distinct from 'object'
    or payload - array['budget_paise','next_promise','quote','confirm_quote'] <> '{}'
    or (not intake and not payload ?& array['budget_paise','next_promise'])
  then raise exception 'Invalid pricing' using errcode='22023'; end if;
  if intake then
    budget := coalesce(previous.budget_paise,budget);
    promise := coalesce(previous.next_promise,promise);
  end if;
  saved := previous.current_quote_version_id;
  price := previous.estimate_paise;
  if item is not null then
    if (intake and (saved is not null or previous.quote_needs_review))
      or (previous.quote_needs_review and payload->'confirm_quote' is distinct from 'true'::jsonb)
    then raise exception 'Review the event quote' using errcode='CR003'; end if;
    if jsonb_typeof(item) is distinct from 'object'
      or not item ?& array['amount_paise','gst','inclusions','extras','deposit_paise','deposit_terms','other_terms','revision_note']
      or item - array['amount_paise','gst','inclusions','extras','deposit_paise','deposit_terms','other_terms','revision_note'] <> '{}'
      or jsonb_typeof(item->'amount_paise') <> 'number'
      or jsonb_typeof(item->'deposit_paise') not in ('number','null')
    then raise exception 'Invalid quote' using errcode='22023'; end if;

    select * into current_terms from public.crm_quote_versions where id=saved and event_id=target;
    price := (item->>'amount_paise')::bigint;
    if saved is null or
      (current_terms.amount_paise,current_terms.gst,current_terms.inclusions,current_terms.extras,
       current_terms.deposit_paise,current_terms.deposit_terms,current_terms.other_terms,current_terms.revision_note)
      is distinct from
      (price,item->>'gst',item->>'inclusions',item->'extras',(item->>'deposit_paise')::bigint,
       item->>'deposit_terms',item->>'other_terms',item->>'revision_note')
    then
      insert into public.crm_quote_versions(event_id,amount_paise,gst,inclusions,extras,
        deposit_paise,deposit_terms,other_terms,revision_note,actor_staff_id)
      values(target,price,item->>'gst',item->>'inclusions',item->'extras',
        (item->>'deposit_paise')::bigint,item->>'deposit_terms',item->>'other_terms',item->>'revision_note',actor)
      returning id into saved;
    end if;
  end if;

  changed := array_remove(array[
    case when previous.budget_paise is distinct from budget then 'budget_paise' end,
    case when previous.estimate_paise is distinct from price then 'estimate_paise' end,
    case when previous.next_promise is distinct from promise then 'next_promise' end
  ],null);
  if cardinality(changed)=0 and previous.current_quote_version_id is not distinct from saved
    then return previous.revision; end if;

  update public.crm_events set budget_paise=budget,next_promise=promise,
    current_quote_version_id=saved,estimate_paise=price,
    quote_needs_review=previous.quote_needs_review and saved is null,
    updated_by=actor,updated_at=case when intake then previous.updated_at else clock_timestamp() end,
    revision=case when intake then previous.revision else previous.revision+1 end
    where id=target returning revision into result;
  if saved is distinct from previous.current_quote_version_id and (not intake or result>1) then
    insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
      values(target,actor,'quote_edited',jsonb_build_object('revision',result,'fields',changed,
        'current_version_id',saved,'previous_version_id',previous.current_quote_version_id,
        'previous_estimate_paise',previous.estimate_paise,'amount_paise',price)
        || case when intake then '{"source":"inquiry"}'::jsonb else '{}'::jsonb end);
  elsif not intake then
    insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
      values(target,actor,'pricing_edited',jsonb_build_object('revision',result,'fields',changed));
  end if;
  return result;
end $$;
revoke all on function crm_private.save_event_pricing(uuid,integer,jsonb)
  from public, anon, authenticated, service_role;

-- Include only the presence of an existing quote in the reviewed match.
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
      (e.current_quote_version_id is not null or e.quote_needs_review) as has_quote,
      owner.display_name as owner, p.full_name as "primary", l.people,
      (select jsonb_agg(jsonb_build_object('name',f.name,'date',f.event_date,'venues',
        crm_private.function_venue_names(f.id))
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

revoke all on function crm_private.inquiry_matches(jsonb)
  from public, anon, authenticated, service_role;
