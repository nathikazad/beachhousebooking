begin;
create extension if not exists pgtap with schema extensions;
select plan(19);
select set_config('request.jwt.claims',jsonb_build_object('sub',
  (select auth_user_id from public.crm_staff where active order by id limit 1))::text,true);

create temp table intake as select jsonb_build_object(
  'request_id',gen_random_uuid(),'owner_staff_id',public.crm_current_staff_id(),
  'received_on','2026-12-18','channel','call',
  'contacts','[{"key":"a","full_name":"Date fixture","phone":"+919850001239","is_primary":true}]'::jsonb,
  'functions','[{"name":"Reception","event_month":"2027-02"},
    {"name":"Wedding","event_date":"2027-02-14","start_time":"16:00","end_time":"21:00"},
    {"name":"Haldi"}]'::jsonb) as payload;
create temp table dates as
  select (crm_private.create_event(payload)->>'event_id')::uuid as target from intake;
create temp table selected as select target,id as fid
  from public.crm_functions join dates on event_id=target where position=1;

select is((select array_agg(coalesce(event_date::text,event_month) order by position)
  from public.crm_functions join dates on event_id=target),array['2027-02','2027-02-14',null],
  'One inquiry stores three precision levels without a made-up day');
select ok((select (crm_private.create_event(payload)->>'replayed')::boolean from intake),
  'Original precision replays');
select throws_ok($$select crm_private.create_event(jsonb_set(payload,'{functions,0,event_month}','"2027-03"'))
  from intake$$,'CR002',null,'A changed month cannot replay');
select is((crm_private.inquiry_matches('[{"phone":"+919850001239"}]')#>>'{events,0,functions,0,month}'),
  '2027-02','Match includes the month');
select throws_ok(format('update public.crm_functions set event_month=%L where id=(select fid from selected)',invalid),
  '23514',null,'Invalid month rejected') from unnest(array['0000-02','2027-13','2027-2','2027-02-01']) invalid;
select throws_ok($$update public.crm_functions set event_date='2027-02-14' where id=(select fid from selected)$$,
  '23514',null,'A date and a month cannot coexist');
select throws_ok($$update public.crm_functions set end_time='17:00' where id=(select fid from selected)$$,
  '23514','Choose an exact day before entering a time','The time guard rejects a new time on a month');
select throws_ok($$select crm_private.change_function(target,1,'add',null,'{"name":"Dinner","start_time":"12:30"}')
  from dates$$,'23514','Choose an exact day before entering a time','No new time-only answers');

select is(crm_private.change_function(target,1,'edit',fid,'{"name":"Reception","event_date":null,"guest_count":42}'),
  2,'An old client can edit the guest count') from selected;
select is((select event_month from public.crm_functions join selected on id=fid),'2027-02',
  'The omitted month is preserved');
select throws_ok($$select crm_private.change_function(target,2,'edit',fid,
  '{"name":"Reception","event_date":"2027-02-21"}') from selected$$,
  '23514',null,'An older editor cannot overwrite a month it did not read');
select is(crm_private.change_function(target,2,'delete',fid,null),3,'Delete month-only') from selected;
select is(crm_private.change_function(target,3,'restore',fid,null),4,'Undo month-only') from selected;
select is((select event_month from public.crm_functions join selected on id=fid),'2027-02',
  'The same month is restored on the same ID');
select is(crm_private.edit_event_section(target,4,jsonb_build_object('section','function','child_id',fid,
  'name','Reception','event_date','2027-02-15','event_month',null)),5,'Explicit day replaces the month')
  from selected;
select is((select array_agg(coalesce(event_date::text,event_month) order by position)
  from public.crm_functions join dates on event_id=target),array['2027-02-15','2027-02-14',null],
  'Finalizing one day leaves siblings untouched');
select * from finish();
rollback;
