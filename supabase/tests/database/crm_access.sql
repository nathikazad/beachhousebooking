begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

select ok(bool_and(relrowsecurity) and array_agg(relname::text) @> array[
    'crm_staff','crm_events','crm_event_contacts','crm_people','crm_functions','crm_follow_ups','crm_event_history',
    'crm_quote_options','crm_quote_versions','crm_function_choices','crm_visits','crm_visit_appointments'
  ],'Core tables exist and every CRM table has RLS') from pg_class
 where relnamespace='public'::regnamespace and relname ~ '^crm_' and relkind in ('r','p');
select ok(bool_and(not has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
  and not has_table_privilege('authenticated',oid,'INSERT,UPDATE,DELETE,TRUNCATE')
  and has_table_privilege('authenticated',oid,'SELECT')), 'Only authenticated reads granted')
 from pg_class where relnamespace='public'::regnamespace and relname ~ '^crm_' and relkind='r';
select ok(bool_and(not has_function_privilege('anon',oid,'EXECUTE')
  and not has_function_privilege('authenticated',oid,'EXECUTE')), 'Private functions not executable')
 from pg_proc where pronamespace='crm_private'::regnamespace;
select ok(not exists(select from pg_constraint where contype='f' and
  conrelid::regclass::text like 'crm_%' and confrelid::regclass::text like 'booking%'),'No Booking dependencies');
select ok(not has_schema_privilege('authenticated','crm_private','usage'),'No browser access to private schema');

set local role anon;
select throws_ok('select * from public.crm_people','42501',null,'Signed out cannot read');
select throws_ok('select public.crm_current_staff()','42501',null,'No signed-out staff row');
select throws_ok('select public.crm_find_submission(gen_random_uuid())','42501',null,'No signed-out recovery');
select throws_ok('select public.crm_current_staff_id()','42501',null,'Signed out cannot execute');
select throws_ok('select crm_private.create_event(''{}'')','42501',null,'Signed out cannot save');
reset role;
select set_config('request.jwt.claims',jsonb_build_object('sub',gen_random_uuid(),'display_name','Demo Tejas')::text,true);
set local role authenticated;
select is((select count(*) from public.crm_staff),0::bigint,'Matching name grants nothing');
select throws_ok('update public.crm_staff set active=true','42501',null,'Approval escalation denied');
select throws_ok('select crm_private.create_event(''{}'')','42501',null,'Unapproved RPC denied');
reset role;
select throws_ok('select crm_private.create_event(''{}'')','42501',null,'Unapproved even via server');
update public.crm_staff set active=false;
select set_config('request.jwt.claims',jsonb_build_object('sub',(select auth_user_id from public.crm_staff limit 1))::text,true);
set local role authenticated;
select is((select count(*) from public.crm_current_staff()),0::bigint,'No stale inactive identity');
select is(public.crm_current_staff_id(),null::uuid,'Inactive staff loses access');
select is((select count(*) from public.crm_staff),0::bigint,'Inactive staff sees no directory');
reset role;
select * from finish();
rollback;
