begin;
create extension if not exists pgtap with schema extensions;
select plan(4);
select is(count(*),2::bigint,'Both intake tables have RLS') from pg_class
 where relnamespace='crm_private'::regnamespace and relname in ('intake_forms','source_photos')
 and relkind='r' and relrowsecurity;
select ok(bool_and(not has_table_privilege(role_name,oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),
  'No API role can access original bytes or draft metadata')
 from pg_class cross join unnest(array['anon','authenticated','service_role']) role_name
 where relnamespace='crm_private'::regnamespace and relname in ('intake_forms','source_photos');
set local role anon;
select throws_ok('select bytes from crm_private.source_photos','42501',null,'No signed-out photos');
set local role authenticated;
select throws_ok('select * from crm_private.intake_forms','42501',null,'No direct form enumeration');
select * from finish();
rollback;
