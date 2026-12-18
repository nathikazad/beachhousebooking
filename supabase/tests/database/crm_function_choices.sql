begin;
create extension if not exists pgtap with schema extensions;
select plan(27);

select set_config('request.jwt.claims', jsonb_build_object('sub',
  (select auth_user_id from public.crm_staff order by id limit 1))::text,true);

select ok(to_regclass('public.crm_stays') is null,'No CRM accommodation storage');
select ok(not exists (select from pg_proc where pronamespace='crm_private'::regnamespace
  and proname in ('write_function_stays','insert_function_details','stay_fields')),
  'No accommodation writers or readers');
select ok(not exists (select from information_schema.columns where table_schema='crm_private'
  and table_name='function_undo' and column_name='stays'),'No accommodation Undo field');

create function pg_temp.save_choices(venues jsonb) returns uuid language plpgsql as $$
declare
  payload jsonb := jsonb_build_object(
    'request_id',gen_random_uuid(),'owner_staff_id',public.crm_current_staff_id(),
    'received_on','2026-12-17','channel','call',
    'contacts','[{"key":"a","full_name":"Demo","phone":"+919876543208","is_primary":true}]'::jsonb,
    'functions',jsonb_build_array(
      jsonb_build_object('name','Sangeet','choices',jsonb_build_object(
        'venues',venues,'dj','yes','kitchen','no','valet',null,'beach_setup','unsure',
        'stay_requested','yes')),
      jsonb_build_object('name','Wedding')));
  saved jsonb := crm_private.create_event(payload);
  target uuid := (saved->>'event_id')::uuid;
begin
  perform crm_private.insert_function_choices(target,payload->'functions');
  return target;
end $$;

select is(crm_private.ordered_venues(array['Daffodil','Villa Armati','Annex']),
  array['Annex','Villa Armati','Daffodil'],'Preserve saved venue order independently of display order');
select throws_ok($$select pg_temp.save_choices('["Daffodil","Annex"]')$$,'23514',null,'Reject reversed venue order');
select throws_ok($$select pg_temp.save_choices('["Annex","Annex"]')$$,'23514',null,'Unique venues');
select throws_ok($$select pg_temp.save_choices('["Other"]')$$,'23514',null,'Only CRM venues');
select is((select count(*) from public.crm_events),0::bigint,'Invalid choice rolls back the whole save');
create temp table inquiry as select pg_temp.save_choices('["Blue House","Annex","Daffodil"]') as id;
select is(crm_private.function_venue_names(id),'["Blue House","Annex","Daffodil"]'::jsonb,'Match venues in saved order')
  from public.crm_functions where position=1;
select is(crm_private.function_venue_names(id),'[]'::jsonb,'No selection')
  from public.crm_functions where position=2;
select throws_ok($$select crm_private.write_function_choices(pg_temp.save_choices('[]'),function_id,to_jsonb(c)-'function_id')
  from public.crm_function_choices c$$,'CR003',null,'Reject cross-event assignment');
select throws_ok($$select crm_private.write_function_choices((select id from inquiry),function_id,
  to_jsonb(c)-'function_id'-'dj') from public.crm_function_choices c$$,'22023',null,'Reject partial replacement');
select ok(not exists (select from information_schema.columns where table_schema='public'
  and table_name='crm_function_choices' and column_name='service_notes'),'No service notes storage');
select lives_ok($$select crm_private.write_function_choices((select id from inquiry),function_id,
  to_jsonb(c)-'function_id'||'{"service_notes":"From an older server"}') from public.crm_function_choices c
  join public.crm_functions f on f.id=c.function_id where f.position=1$$,'An older server can still send service notes');
select is((select crm_private.choice_fields(c) from public.crm_function_choices c
  join public.crm_functions f on f.id=c.function_id where f.position=1),
  '{"venues":["Blue House","Annex","Daffodil"],"dj":"yes","kitchen":"no","valet":null,"beach_setup":"unsure","stay_requested":"yes"}'::jsonb,
  'Service notes are discarded');
select throws_ok($$update public.crm_function_choices set dj='maybe'$$,'23514',null,'Constrained answers');
select throws_ok($$select crm_private.change_function_with_choices(event_id,1,'edit',function_id,
  jsonb_build_object('name','bad','choices',(to_jsonb(c)-'function_id')||'{"dj":"maybe"}'))
  from public.crm_function_choices c join public.crm_functions f on f.id=c.function_id$$,
  '23514',null,'Bad choice rolls back an edit');
select throws_ok($$select crm_private.change_function_with_choices(id,1,'add',null,
  '{"name":"Ceremony","stays":[{"property":"Old form"}]}') from inquiry$$,
  '22023',null,'An old function command cannot silently lose retired fields');
select is((select revision from public.crm_events),1,'Revision rolled back with the choice');
-- A storage-only column must not become part of the wire value or the Undo snapshot.
alter table public.crm_function_choices add column audit_stamp timestamptz;
create temp table before_delete as select * from public.crm_function_choices;
select throws_ok($$select crm_private.write_function_choices((select id from inquiry),function_id,to_jsonb(c))
  from before_delete c$$,'22023',null,'Reject storage-only fields and client IDs');
select is(crm_private.change_function((select id from inquiry),1,'delete',function_id,null),2,
  'An older server can delete a function') from before_delete;
select is(crm_private.change_function((select id from inquiry),2,'restore',function_id,null),3,
  'An older server can undo the deletion') from before_delete;
select results_eq('select * from public.crm_function_choices','select * from before_delete',
  'Original signature restores the function choices, including notes');
set local role authenticated;
select is((select count(*) from public.crm_function_choices where kitchen='no' and valet is null
  and beach_setup='unsure'),1::bigint,'Staff can distinguish no, unanswered and unsure');
select throws_ok('delete from public.crm_function_choices','42501',null,'No direct edits');
select set_config('request.jwt.claims','{}',true);
select is((select count(*) from public.crm_function_choices),0::bigint,'No access without staff membership');
set local role anon;
select throws_ok('select * from public.crm_function_choices','42501',null,'Anonymous read denied');
select * from finish();
rollback;
