begin;
create extension if not exists pgtap with schema extensions;
select plan(10);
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
select throws_ok($$select crm_private.write_function_stays(gen_random_uuid(),id,'[]')
  from public.crm_functions where event_id=(select id from test_event)$$,'CR003',null,'Wrong event rejected');
select is((select count(*) from crm_stays join crm_functions f on f.id=function_id
  where f.event_id=(select id from test_event)),2::bigint,'Original rows preserved');
select pg_temp.replace_stays('[]');
select is((select count(*) from crm_stays join crm_functions f on f.id=function_id
  where f.event_id=(select id from test_event)),0::bigint,'Explicit clear');
select set_config('request.jwt.claims','{}',true);
select throws_ok($$select pg_temp.replace_stays('[]')$$,'42501',null,'Approval rechecked');
select * from finish();
rollback;
