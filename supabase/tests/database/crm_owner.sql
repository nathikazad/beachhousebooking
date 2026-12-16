begin;
create extension if not exists pgtap with schema extensions;
select plan(6);
select ok(not exists (
  select from unnest(array['anon','authenticated','service_role']) r
  where has_table_privilege(r,'crm_private.owner_receipts','SELECT,INSERT,UPDATE,DELETE')
    or has_function_privilege(r,'crm_private.change_owner(uuid,integer,uuid,uuid)','EXECUTE')
), 'No direct owner writes or receipt access');
select throws_ok($$select crm_private.change_owner(gen_random_uuid(),1,gen_random_uuid(),gen_random_uuid())$$,
  '42501',null,'No access without approved staff');
select set_config('request.jwt.claims',jsonb_build_object('sub',
  (select auth_user_id from public.crm_staff order by id limit 1))::text,true);
create temp table wedding as select
  (crm_private.create_event(jsonb_build_object(
    'request_id',gen_random_uuid(),'owner_staff_id',public.crm_current_staff_id(),
    'received_on','2026-12-17','channel','call',
    'contacts','[{"key":"a","full_name":"Demo","phone":"+919876543210","is_primary":true}]'::jsonb,
    'functions','[{"name":"Haldi"},{"name":"Wedding"}]'::jsonb,
    'follow_ups',jsonb_build_array(jsonb_build_object('recipient_key','a','action','call',
      'due_at','2026-12-18T00:05+05:30','assignee_staff_id',public.crm_current_staff_id()))
  ))->>'event_id')::uuid as event_id;
select is(crm_private.change_owner(event_id,1,public.crm_current_staff_id(),gen_random_uuid()),1,
  'Choosing the same owner preserves the revision') from wedding;
select is((select count(*) from public.crm_event_history where kind='owner_changed' and event_id in (select event_id from wedding)),
  0::bigint,'No false ownership changes');
update public.crm_staff set active=false where id<>public.crm_current_staff_id();
select throws_ok($$select crm_private.change_owner(event_id,1,
  (select id from public.crm_staff where not active limit 1),gen_random_uuid()) from wedding$$,
  'CR004',null,'Cannot transfer to a deactivated rep');
update public.crm_events set stage='lost',updated_by=public.crm_current_staff_id(),revision=2
  where id in (select event_id from wedding);
select throws_ok($$select crm_private.change_owner(event_id,2,public.crm_current_staff_id(),gen_random_uuid()) from wedding$$,
  'CR003',null,'Cannot transfer a closed event');
select * from finish();
rollback;
