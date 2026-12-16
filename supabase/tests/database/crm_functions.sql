begin;
create extension if not exists pgtap with schema extensions;
select plan(6);
select ok(not has_table_privilege('authenticated','crm_private.function_undo','SELECT,INSERT,UPDATE,DELETE'),
  'Undo snapshots are not exposed to staff clients');
select throws_ok($$select crm_private.change_function(gen_random_uuid(),1,'delete',gen_random_uuid(),null)$$,
  '42501',null,'Missing actor cannot mutate functions');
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
create temp table selected as select event_id,id from public.crm_functions join wedding using(event_id) where position=1;
select is(crm_private.change_function(event_id,1,'delete',id,null),2,'Delete advances revision') from selected;
update crm_private.function_undo set expires_at=now()-interval '1 second';
select throws_ok($$select crm_private.change_function(event_id,2,'restore',id,null) from selected$$,
  'CR003',null,'Expired snapshot cannot be restored');
select is((select revision from public.crm_events join wedding on id=wedding.event_id),2,'Failed restore rolls back revision');
select is((select count(*) from public.crm_event_history join wedding using(event_id)),2::bigint,'No false history');
select * from finish();
rollback;
