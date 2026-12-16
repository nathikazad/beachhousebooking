begin;
create extension if not exists pgtap with schema extensions;
select plan(4);
select is(count(*),3::bigint,'Link, coverage and replay rows are private with RLS') from pg_class
 where relnamespace='crm_private'::regnamespace and relname in ('booking_references','booking_coverage','booking_receipts')
 and relrowsecurity and not has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE')
 and not has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE');
select ok(not exists (select from pg_constraint where contype='f' and confrelid='public.bookings'::regclass
 and connamespace='crm_private'::regnamespace),'CRM cannot block Booking deletion');
set local role authenticated;
select lives_ok('select id,status from public.bookings limit 1','Existing signed-in Booking read');
select throws_ok('select * from crm_private.booking_references','42501',null,'API only');
select * from finish();
rollback;
