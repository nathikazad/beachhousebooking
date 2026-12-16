begin;
create extension if not exists pgtap with schema extensions;
select plan(8);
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
  'functions','[{"name":"Wedding"}]'::jsonb,
  'follow_ups',jsonb_build_array(jsonb_build_object('recipient_key','a','assignee_staff_id',public.crm_current_staff_id(),
    'action','call','due_at','2026-12-18T12:00+05:30'))))->>'event_id')::uuid as id;
select throws_ok($$select crm_private.add_inquiry(id,2,'{}') from inquiry$$,'CR003',null,'Stale revision');
update public.crm_follow_ups set completed_by=public.crm_current_staff_id(),completed_at=now();
update public.crm_events set stage='lost';
select is(crm_private.inquiry_matches('[{"phone":"+919876543210"}]') #>> '{events,0,stage}',
  'lost','Closed events remain visible');
select throws_ok($$select crm_private.add_inquiry(id,1,'{}') from inquiry$$,'CR003',null,'Cannot reopen lost event');
update public.crm_events set stage='converted';
select throws_ok($$select crm_private.add_inquiry(id,1,'{}') from inquiry$$,'CR003',null,'Cannot reopen converted event');
select is((select count(*) from public.crm_event_history),1::bigint,'No changes after refusals');
select * from finish();
rollback;
