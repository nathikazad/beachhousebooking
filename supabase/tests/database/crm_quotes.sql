begin;
create extension if not exists pgtap with schema extensions;
select plan(12);
select ok(crm_private.valid_quote_extras('[{"name":"Valet","price_paise":null},{"name":"DJ","price_paise":0}]'),
  'Unknown price and zero are separate answers');
select ok(not crm_private.valid_quote_extras('[{"name":"DJ","price_paise":0.5}]'),'No fraction of a paisa');
select ok(not crm_private.valid_quote_extras('[{"name":"DJ","price_paise":-1}]'),'No negative extra');
select ok(not crm_private.valid_quote_extras('[{"name":"DJ","price_paise":9007199254740992}]'),'Safe prices');
select ok(not crm_private.valid_quote_extras('[{"name":"DJ","price_paise":1,"private":true}]'),'Only known fields');
select ok(not crm_private.valid_quote_extras('[{"name":"DJ","price_paise":"0"}]'),'No price coercion');
select throws_ok($$select crm_private.append_quote(gen_random_uuid(),'{}',false)$$,
  '42501',null,'Server requires an actor');
set local role anon;
select throws_ok('select * from public.crm_quote_options','42501',null,'Signed out cannot see options');
select throws_ok('select * from public.crm_quote_versions','42501',null,'Signed out cannot see terms');
reset role;
select set_config('request.jwt.claims',jsonb_build_object('sub',gen_random_uuid())::text,true);
set local role authenticated;
select is((select count(*) from public.crm_quote_versions),0::bigint,'No versions visible without approval');
select throws_ok('delete from public.crm_quote_versions','42501',null,'No browser deletion');
select throws_ok('update public.crm_quote_options set position=2','42501',null,'No browser edits');
reset role;
select * from finish();
rollback;
