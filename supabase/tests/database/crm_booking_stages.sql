begin;
create extension if not exists pgtap with schema extensions;
select plan(28);
select ok(not exists(select from unnest(array['anon','authenticated','service_role']) r
  where has_function_privilege(r,'crm_private.set_open_stage(uuid,integer,text,uuid,boolean)','execute')
    or has_table_privilege(r,'public.crm_events','update')),
  'Only the server may change stages');
select throws_ok($$select crm_private.set_open_stage(gen_random_uuid(),1,'quote_sent',gen_random_uuid())$$,
  '42501',null,'Staff membership required');
select set_config('request.jwt.claims',jsonb_build_object('sub',
  (select auth_user_id from public.crm_staff where active order by id limit 1))::text,true);
create temp table sample as select gen_random_uuid() as request,(crm_private.create_event(jsonb_build_object(
  'request_id',gen_random_uuid(),'owner_staff_id',public.crm_current_staff_id(),
  'channel','call','received_on','2026-12-17',
  'contacts','[{"key":"a","is_primary":true,"full_name":"Test","phone":"+919876543210"}]'::jsonb,
  'functions','[{"name":"Wedding"},{"name":"Dinner"}]'::jsonb))->>'event_id')::uuid as id;
select throws_ok($$select crm_private.set_open_stage(id,1,'confirmed',request) from sample$$,
  '22023',null,'Only Booking can confirm');
select is((crm_private.set_open_stage(id,1,'quote_sent',request)).replayed,false,'Quote without an amount') from sample;
select is((crm_private.set_open_stage(id,1,'quote_sent',request)).replayed,true,'Replay after lost response') from sample;
select throws_ok($$select crm_private.set_open_stage(id,1,'new_inquiry',request) from sample$$,
  'CR002',null,'Changed retry rejected');
select is((select count(*) from public.crm_event_history where event_id=(select id from sample) and kind='quote_sent'),
  0::bigint,'A manual label does not invent an offer');
select is((crm_private.set_open_stage(id,2,'new_inquiry',gen_random_uuid())).replayed,false,
  'Revert external quote directly') from sample;
insert into public.crm_follow_ups(event_id,assignee_staff_id,due_at,created_by,task)
select id,public.crm_current_staff_id(),now(),public.crm_current_staff_id(),'Call' from sample;
insert into public.crm_visit_appointments(event_id,scheduled_at,scheduled_by)
select id,now(),public.crm_current_staff_id() from sample;
update public.crm_events set stage='lost',revision=4 where id=(select id from sample);
insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
select id,public.crm_current_staff_id(),'no_response','{"revision":4,"stage":"lost","previous_stage":"new_inquiry"}' from sample;
select throws_ok($$select crm_private.set_open_stage(id,4,'new_inquiry',gen_random_uuid(),true) from sample$$,
  'CR003',null,'An active owner cannot be displaced on reopen');
select is((crm_private.set_open_stage(id,4,'quote_sent',gen_random_uuid())).replayed,false,
  'Reopen directly at another stage without a price') from sample;
select ok((select closed_by_event from public.crm_follow_ups where event_id=(select id from sample))
  and (select closed_by_event from public.crm_visit_appointments where event_id=(select id from sample)),
  'Old work stays closed');
insert into public.crm_follow_ups(event_id,assignee_staff_id,due_at,created_by,task)
select id,public.crm_current_staff_id(),now(),public.crm_current_staff_id(),'New call' from sample;
insert into public.crm_visit_appointments(event_id,scheduled_at,scheduled_by)
select id,now(),public.crm_current_staff_id() from sample;
insert into public.bookings(id,client_name,client_phone_number,status,check_in)
values(900007,'Test','+919876543210','preconfirmed','2027-01-01');
insert into crm_private.booking_references(booking_id,event_id,verified_status,verified_by,details_hash,previous_stage,revision)
select 900007,id,'preconfirmed',public.crm_current_staff_id(),'fixture','quote_sent',6 from sample;
insert into crm_private.booking_coverage(booking_id,event_id,function_id,function_name)
select 900007,e.id,f.id,f.name from sample e join public.crm_functions f on f.event_id=e.id;
update public.crm_events set held_count=2,booking_stage='pre_confirmed',revision=6 where id=(select id from sample);
select is((select count(*) from public.crm_follow_ups where event_id=(select id from sample) and completed_at is null),
  1::bigint,'All held keeps follow-ups open');
select throws_ok($$update public.crm_events set stage='lost' where id=(select id from sample)$$,
  'CR003',null,'No loss through live coverage');
select throws_ok($$select crm_private.set_open_stage(id,6,'new_inquiry',gen_random_uuid()) from sample$$,
  'CR003',null,'No manual override');
select throws_ok($$update public.crm_events set booking_stage='confirmed',confirmed_count=2,held_count=0,fully_confirmed=true
  where id=(select id from sample)$$,'CR003',null,'No closure while Booking says held');
update public.bookings set status='confirmed' where id=900007;
update public.crm_events set booking_stage='confirmed',held_count=0,confirmed_count=2,fully_confirmed=true,revision=7
  where id=(select id from sample);
select ok(not exists(select from public.crm_follow_ups where event_id=(select id from sample) and completed_at is null)
  and not exists(select from public.crm_visit_appointments where event_id=(select id from sample) and not closed_by_event),
  'Actual full confirmation closes work');
select throws_ok($$insert into public.crm_visit_appointments(event_id,scheduled_at,scheduled_by)
  select id,now(),public.crm_current_staff_id() from sample$$,'CR003',null,'Cannot schedule on fully confirmed inquiry');
select throws_ok($$insert into public.crm_follow_ups(event_id,assignee_staff_id,due_at,created_by,task)
  select id,public.crm_current_staff_id(),now(),public.crm_current_staff_id(),'Call' from sample$$,
  'CR003',null,'Cannot add follow-up on fully confirmed inquiry');
select is(crm_private.inquiry_matches('[{"phone":"+919876543210"}]') #>> '{events,0,stage}',
  'confirmed','Matching sees the effective status');
select throws_ok($$select crm_private.change_owner(id,7,public.crm_current_staff_id(),gen_random_uuid()) from sample$$,
  'CR003',null,'Owner change on a fully confirmed inquiry is rejected');
select throws_ok($$select crm_private.add_inquiry(id,7,'{}') from sample$$,
  'CR003',null,'No appended inquiry on full confirmation');

-- Reopening when the historical owner has since left requires explicit
-- acceptance. No other owner can be supplied by an untrusted client.
insert into auth.users(id) values ('a5451a8a-0a9d-43c1-9e98-efbecb7fb3dd');
insert into public.crm_staff(auth_user_id,display_name,active)
  values('a5451a8a-0a9d-43c1-9e98-efbecb7fb3dd','Former rep',false);
-- A closed event does not block deactivation. Reopening due to Booking
-- keeps the original owner visible and requires reassignment.
update public.crm_staff set active=true where auth_user_id='a5451a8a-0a9d-43c1-9e98-efbecb7fb3dd';
update public.crm_events set owner_staff_id=(select id from public.crm_staff
  where auth_user_id='a5451a8a-0a9d-43c1-9e98-efbecb7fb3dd') where id=(select id from sample);
set constraints all immediate;
select lives_ok($$update public.crm_staff set active=false where auth_user_id='a5451a8a-0a9d-43c1-9e98-efbecb7fb3dd'$$,
  'Fully confirmed work permits deactivation');
update public.bookings set status='inquiry' where id=900007;
update crm_private.booking_coverage set retired_at=clock_timestamp() where booking_id=900007;
select lives_ok($$update public.crm_events set booking_stage=null,confirmed_count=0,fully_confirmed=false,
  revision=8 where id=(select id from sample)$$, 'Cancellation retains an inactive owner');
select ok((select legacy_review from public.crm_events where id=(select id from sample)),
  'Inactive owner flagged for reassignment');
set constraints all deferred;
create temp table inactive_owner as select (crm_private.create_event(jsonb_build_object(
  'request_id',gen_random_uuid(),'owner_staff_id',public.crm_current_staff_id(),
  'channel','call','received_on','2026-12-17',
  'contacts','[{"key":"a","is_primary":true,"full_name":"Test","phone":"+919876543210"}]'::jsonb,
  'functions','[{"name":"Wedding"}]'::jsonb))->>'event_id')::uuid as id;
update public.crm_events set stage='lost',revision=2,owner_staff_id=(select id from public.crm_staff
  where auth_user_id='a5451a8a-0a9d-43c1-9e98-efbecb7fb3dd') where id=(select id from inactive_owner);
insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
select id,public.crm_current_staff_id(),'no_response','{"revision":2,"stage":"lost","previous_stage":"new_inquiry"}' from inactive_owner;
select throws_ok($$select crm_private.set_open_stage(id,2,'new_inquiry',gen_random_uuid()) from inactive_owner$$,
  'CR004',null,'An inactive owner requires explicit acceptance');
select is((crm_private.set_open_stage(id,2,'new_inquiry',gen_random_uuid(),true)).replayed,false,
  'Current rep accepts ownership') from inactive_owner;
select is((select owner_staff_id from public.crm_events where id=(select id from inactive_owner)),
  public.crm_current_staff_id(),'Reopened inquiry belongs to the verified rep');
update public.crm_events set manual_stage_unknown=true where id=(select id from inactive_owner);
select is((crm_private.set_open_stage(id,3,'new_inquiry',gen_random_uuid())).replayed,false,
  'Rep can resolve an unknown prior stage as New') from inactive_owner;
set constraints all immediate;
select * from finish();
rollback;
