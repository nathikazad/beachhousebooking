-- BH-101. Bind the reviewed decision to the quote state without exposing
-- amounts or terms. A price awaiting staff review is not a blank to fill.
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
