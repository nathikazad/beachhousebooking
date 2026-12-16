begin;
create extension if not exists pgtap with schema extensions;
select plan(17);
select set_config('request.jwt.claims',jsonb_build_object('sub',
  (select auth_user_id from public.crm_staff order by id limit 1))::text,true);

create temp table test_event as
select (crm_private.create_event(jsonb_build_object(
  'request_id',gen_random_uuid(),'owner_staff_id',public.crm_current_staff_id(),
  'received_on','2026-12-17','channel','call',
  'contacts','[{"key":"a","full_name":"Demo","phone":"+919876500109","is_primary":true}]'::jsonb,
  'functions','[{"name":"Wedding"},{"name":"Reception"}]'::jsonb,
  'follow_ups',jsonb_build_array(jsonb_build_object('recipient_key','a','action','call',
    'due_at','2026-12-18T00:05+05:30','assignee_staff_id',public.crm_current_staff_id()))
))->>'event_id')::uuid as id;

create function pg_temp.replace_stays(items jsonb) returns void language sql as $$
  select crm_private.write_function_stays(event_id,id,items)
    from public.crm_functions where event_id=(select id from test_event) and position=1
$$;

select lives_ok($$select pg_temp.replace_stays('[{"arrival_date":"2027-02-14","departure_date":"2027-02-14"},
  {"arrival_time":"23:30","departure_time":"00:15"}]')$$,'Partial times and dates stay unknown');
select throws_ok($$select pg_temp.replace_stays('[{"property":"Blue House"},{"guest_count":-1}]')$$,
  '23514',null,'Invalid second row rolls back the whole edit');
select throws_ok($$select pg_temp.replace_stays('[{"arrival_date":"2027-03-01","departure_date":"2027-02-28"}]')$$,
  '23514',null,'Earlier day');
select throws_ok($$select pg_temp.replace_stays('[{"arrival_date":"2027-02-14","departure_date":"2027-02-14",
  "arrival_time":"12:00","departure_time":"12:00"}]')$$,'23514',null,'Simultaneous departure');
select throws_ok($$select pg_temp.replace_stays('[{}]')$$,'23514',null,'No empty stay');
select throws_ok($$select pg_temp.replace_stays(null)$$,'22023',null,'Null never clears');
select throws_ok($$select pg_temp.replace_stays('[{"property":"Glass House","guests":8}]')$$,
  '22023',null,'Reject unknown fields instead of losing guest counts');
select throws_ok($$select crm_private.write_function_stays(gen_random_uuid(),id,'[]')
  from public.crm_functions where event_id=(select id from test_event)$$,'CR003',null,'Wrong event rejected');
select is((select count(*) from crm_stays join crm_functions f on f.id=function_id
  where f.event_id=(select id from test_event)),2::bigint,'Original rows preserved');
select pg_temp.replace_stays('[]');
select is((select count(*) from crm_stays join crm_functions f on f.id=function_id
  where f.event_id=(select id from test_event)),0::bigint,'Explicit clear');

select throws_ok($$select crm_private.change_function(id,1,'add',null,
  '{"name":"Bad add","stays":[{"property":"First"},{"guest_count":-1}]}') from test_event$$,
  '23514',null,'Failed stay rolls back the add and its revision');
select is(crm_private.change_function(id,1,'add',null,
  '{"name":"Wedding","choices":{"venues":["Annex"],"dj":null,"kitchen":"no","beach_setup":null,
    "stay_requested":"yes","valet":null,"service_notes":"Services"},
    "stays":[{"property":"Blue House","guest_count":8,"arrival_date":"2027-01-04","arrival_time":"21:00",
    "departure_date":"2027-01-05","departure_time":"09:00","notes":"Family"},{"property":"Glass House"}]}'),
  2,'Original entry point adds choices and stays') from test_event;
alter table public.crm_stays add column audit_stamp timestamptz;
create temp table added as select f.id, f.event_id from public.crm_functions f
  where f.event_id=(select id from test_event) and position=3;
create temp table before_delete as select * from public.crm_stays where function_id=(select id from added);
select is(crm_private.change_function(event_id,2,'delete',id,null),3,'Delete via original entry point') from added;
select is(crm_private.change_function(event_id,3,'restore',id,null),4,'Undo via original entry point') from added;
select results_eq('select * from public.crm_stays where function_id=(select id from added) order by position',
  'select * from before_delete order by position','Restore ordered stays without copying storage-only keys');
select is((select array_agg(property order by position) from public.crm_stays s
  join public.crm_function_choices c using (function_id) where function_id=(select id from added)
    and c.stay_requested='yes' and c.venues=array['Annex'] and c.kitchen='no'),
  array['Blue House','Glass House'],'Choices and both stays belong to the restored function');
select set_config('request.jwt.claims','{}',true);
select throws_ok($$select pg_temp.replace_stays('[]')$$,'42501',null,'Approval rechecked');
select * from finish();
rollback;
