begin;
create extension if not exists pgtap with schema extensions;
select plan(16);
select ok(crm_private.valid_quote_extras('[{"name":"Valet","price_paise":null},{"name":"DJ","price_paise":0}]'),
  'Unknown price and zero are separate answers');
select ok(not crm_private.valid_quote_extras('[{"name":"DJ","price_paise":0.5}]'),'No fraction of a paisa');
select ok(not crm_private.valid_quote_extras('[{"name":"DJ","price_paise":-1}]'),'No negative extra');
select ok(not crm_private.valid_quote_extras('[{"name":"DJ","price_paise":9007199254740992}]'),'Safe prices');
select ok(not crm_private.valid_quote_extras('[{"name":"DJ","price_paise":1,"private":true}]'),'Only known fields');
select ok(not crm_private.valid_quote_extras('[{"name":"DJ","price_paise":"0"}]'),'No price coercion');
select throws_ok($$select crm_private.save_event_pricing(gen_random_uuid(),1,'{}')$$,
  '42501',null,'Server requires an actor');
set local role anon;
select throws_ok('select * from crm_private.bh101_recovery','42501',null,'Signed out cannot see the backup');
select throws_ok('select * from public.crm_quote_versions','42501',null,'Signed out cannot see terms');
reset role;
select set_config('request.jwt.claims',jsonb_build_object('sub',gen_random_uuid())::text,true);
set local role authenticated;
select is((select count(*) from public.crm_quote_versions),0::bigint,'No versions visible without approval');
select throws_ok('delete from public.crm_quote_versions','42501',null,'No browser deletion');
select throws_ok('update public.crm_quote_versions set amount_paise=0','42501',null,'No browser edits');
select throws_ok('select * from crm_private.bh101_recovery','42501',null,'No browser recovery access');
reset role;
select ok(to_regclass('public.crm_quote_options') is null,'No package table');
select ok(not exists(select from information_schema.columns where table_schema='public'
  and table_name='crm_quote_versions' and column_name in ('option_id','name','version')),
  'Versions have no package identity, name or sequence');
select ok(not has_table_privilege('service_role','crm_private.bh101_recovery','select,insert,update,delete,truncate'),
  'No service role access to retired data');
select * from finish();
rollback;
