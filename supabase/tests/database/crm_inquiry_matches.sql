begin;
create extension if not exists pgtap with schema extensions;
select plan(19);
select ok(not has_table_privilege('authenticated','crm_private.inquiry_submissions','SELECT,INSERT,UPDATE,DELETE'),
  'Submission receipts are private');
select throws_ok($$select crm_private.inquiry_matches('[]')$$,'42501',null,'No anonymous lookup');
select throws_ok($$select crm_private.add_inquiry(gen_random_uuid(),1,'{}')$$,'42501',null,'No anonymous append');
select set_config('request.jwt.claims',jsonb_build_object('sub',
  (select auth_user_id from public.crm_staff order by id limit 1))::text,true);
create temp table inquiry as select (crm_private.create_event(jsonb_build_object(
  'request_id',gen_random_uuid(),'owner_staff_id',public.crm_current_staff_id(),
  'channel','call','received_on','2026-12-17',
  'contacts','[{"key":"a","is_primary":true,"full_name":"Test","phone":"+919876543210"}]'::jsonb,
  'functions','[{"name":"Wedding"},{"name":"Reception"}]'::jsonb,
  'follow_ups',jsonb_build_array(jsonb_build_object('recipient_key','a','assignee_staff_id',public.crm_current_staff_id(),
    'action','call','due_at','2026-12-18T12:00+05:30'))))->>'event_id')::uuid as id;
select ok(not exists (
  select from unnest(array['anon','authenticated','service_role']) as role_name
  where has_function_privilege(role_name, 'crm_private.function_venue_names(uuid)', 'execute')
     or has_function_privilege(role_name, 'crm_private.inquiry_matches(jsonb)', 'execute')
), 'Both venue names and match lookup remain private');
create temp table original_review as
  select crm_private.inquiry_matches('[{"phone":"+919876543210"}]') as review;
select is(review #> '{events,0,functions,0,venues}', '[]'::jsonb,
  'An event without venue selections has an empty list') from original_review;

select is(review #>> '{events,0,quote_state}', 'empty',
  'A new unpriced match can receive a quote') from original_review;
update public.crm_events set quote_needs_review=true where id=(select id from inquiry);
create temp table flagged_review as
  select crm_private.inquiry_matches('[{"phone":"+919876543210"}]') as review;
select is(review #>> '{events,0,quote_state}', 'unresolved',
  'History awaiting confirmation cannot be filled as an empty quote') from flagged_review;
select isnt(f.review->>'snapshot', o.review->>'snapshot',
  'An unresolved quote invalidates the previously empty review') from flagged_review f, original_review o;
update public.crm_events set quote_needs_review=false where id=(select id from inquiry);

-- Simulate the venue owner's replacement inside this rolled-back test only.
-- It must receive the function ID, not the event ID or the first function's ID.
create or replace function crm_private.function_venue_names(function_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select case when exists (
    select from public.crm_functions where id=function_id and name='Reception'
  ) then '["Glass House","Annex"]'::jsonb else '[]'::jsonb end
$$;
create temp table venue_review as
  select crm_private.inquiry_matches('[{"phone":"+919876543210"}]') as review;
select is(review #> '{events,0,functions,0,venues}', '[]'::jsonb,
  'Other functions stay separate') from venue_review;
select is(review #> '{events,0,functions,1,venues}', '["Glass House","Annex"]'::jsonb,
  'Match shows the selected names in venue order') from venue_review;
select isnt(v.review->>'snapshot', o.review->>'snapshot',
  'A venue change invalidates the previous review') from venue_review v, original_review o;
select is((select revision from public.crm_events where id=(select id from inquiry)), 1,
  'Venue lookup does not edit the event');
select throws_ok($$select crm_private.add_inquiry(id,2,'{}') from inquiry$$,'CR003',null,'Stale revision');
update public.crm_follow_ups set completed_by=public.crm_current_staff_id(),completed_at=now() where event_id=(select id from inquiry);
update public.crm_events set stage='lost' where id=(select id from inquiry);
select is(crm_private.inquiry_matches('[{"phone":"+919876543210"}]') #>> '{events,0,stage}',
  'lost','Closed events remain visible');
select throws_ok($$select crm_private.add_inquiry(id,1,'{}') from inquiry$$,'CR003',null,'Cannot reopen lost event');
update public.crm_events set stage='converted' where id=(select id from inquiry);
select throws_ok($$select crm_private.add_inquiry(id,1,'{}') from inquiry$$,'CR003',null,'Cannot reopen converted event');
select is((select count(*) from public.crm_event_history where event_id=(select id from inquiry)),1::bigint,'No changes after refusals');
-- The integration suite exercises new inquiries. Check the other open stage here.
update public.crm_events set stage='quote_sent' where id=(select id from inquiry);
select lives_ok($$select crm_private.add_inquiry(id,1,jsonb_build_object(
  'contacts',jsonb_build_array(jsonb_build_object('key','a','existing_person_id',
    (select person_id from public.crm_event_contacts where event_id=inquiry.id and is_primary))),
  'functions','[{"name":"Lunch"}]'::jsonb,
  'follow_ups',jsonb_build_array(jsonb_build_object('recipient_key','a','assignee_staff_id',public.crm_current_staff_id(),
    'action','call','due_at','2026-12-19T12:00+05:30')),
  'budget_paise',0,'estimate_paise',100,'next_promise','Sample','progress_note','Staff only','notes','History'
)) from inquiry$$, 'A quoted event accepts additional details');
select is((select details->'inquiry' from public.crm_event_history where event_id=(select id from inquiry)
  and kind='inquiry_added'), '{"notes":"History"}'::jsonb, 'The history projection excludes private fields');
select * from finish();
rollback;
