-- Run via scripts/crm-upgrade.mjs after the date migration.
-- The savepoint also proves a failed upgrade rolls back schema and data.
begin;
select set_config('request.jwt.claims',jsonb_build_object('sub',
  (select auth_user_id from public.crm_staff where active order by id limit 1))::text,true);
create temp table fixture as
select n,(crm_private.create_event(jsonb_build_object(
  'request_id',gen_random_uuid(),'owner_staff_id',public.crm_current_staff_id(),
  'channel','call','received_on','2026-12-17',
  'contacts','[{"key":"a","is_primary":true,"full_name":"Test","phone":"+919876543210"}]'::jsonb,
  'functions',case when n=2 then '[{"name":"Wedding","event_date":"2027-01-01"},{"name":"Dinner"}]'::jsonb
    else '[{"name":"Wedding","event_date":"2027-01-01"}]'::jsonb end))->>'event_id')::uuid as id
from generate_series(1,10) n;
insert into public.crm_follow_ups(event_id,assignee_staff_id,due_at,created_by,task)
select id,public.crm_current_staff_id(),now(),public.crm_current_staff_id(),'Call' from fixture;
insert into public.bookings(id,client_name,client_phone_number,status,check_in,json)
select -n,'Test','+919876543210',state::public.status,'2027-01-01',
  array[jsonb_build_object('client',jsonb_build_object('name','Test','phone','+919876543210'),
    'status',state,'bookingType','Event','events','[{"eventName":"Wedding","properties":["Blue House"],
      "startDateTime":"2027-01-01T10:00:00+05:30","endDateTime":"2027-01-01T12:00:00+05:30"}]'::jsonb)]
from (values (-900001,'preconfirmed'),(-900002,'preconfirmed'),(-900003,'confirmed'),(-900004,'cancelled'),(-900006,'confirmed'),(-900007,'cancelled'),(-900008,'preconfirmed')) v(n,state);
update public.bookings set json[1]=jsonb_set(json[1],'{events,0,properties,0}',
  to_jsonb(case when id=900002 then 'Glass House'::text else 'Meadow Lane' end)) where id in (900002,900003);
insert into public.booking_occupancies(booking_id,event_key,event_name,property,starts_at,ends_at,status)
select id,'wedding','Wedding','bluehouse','2027-01-01 10:00+05:30','2027-01-01 12:00+05:30',status
from public.bookings where id in (900001,900006);
insert into public.booking_occupancies(booking_id,event_key,event_name,property,starts_at,ends_at,status)
select id,'wedding','Wedding','glasshouse','2027-01-01 10:00+05:30','2027-01-01 12:00+05:30',status
from public.bookings where id=900002;
insert into public.booking_occupancies(booking_id,event_key,event_name,property,starts_at,ends_at,status)
select id,'wedding','Wedding','meadowlane','2027-01-01 10:00+05:30','2027-01-01 12:00+05:30',status
from public.bookings where id=900003;
update public.bookings set json[1]=jsonb_set(json[1],'{events,0,startDateTime}',
  '"2027-01-01T08:00:00+05:30"') where id=900008;
update public.bookings set json[1]=jsonb_set(json[1],'{events,0,endDateTime}',
  '"2027-01-01T09:00:00+05:30"') where id=900008;
insert into public.booking_occupancies(booking_id,event_key,event_name,property,starts_at,ends_at,status)
select id,'wedding','Wedding','bluehouse','2027-01-01 08:00+05:30','2027-01-01 09:00+05:30',status
from public.bookings where id=900008;
update public.bookings set client_name='Different' where id=900007;
insert into crm_private.booking_references(booking_id,event_id,verified_status,verified_by,details_hash,previous_stage,revision)
select 900000+n,id,'preconfirmed',public.crm_current_staff_id(),'fixture','quote_sent',2 from fixture where n<=8;
insert into crm_private.booking_coverage(booking_id,event_id,function_id,function_name)
select 900000+n,e.id,f.id,f.name from fixture e join public.crm_functions f on f.event_id=e.id and f.position=1 where n<=8;
update public.crm_events set stage='converted',revision=2 where id in(select id from fixture where n not in (2,8));
update public.crm_events set stage='lost',revision=2 where id=(select id from fixture where n=8);
insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
select id,public.crm_current_staff_id(),'stage_changed',
  '{"previous_stage":"quote_sent","stage":"converted","revision":2}'::jsonb from fixture where n=10;
set constraints all immediate;
set constraints all deferred;
savepoint before_upgrade;
-- APPLY BH-110
do $$
begin
  if (select count(*) from fixture x join public.crm_events e using(id) where
    case x.n
      when 1 then e.stage='quote_sent' and e.booking_stage='pre_confirmed' and e.legacy_review and not e.fully_confirmed
      when 2 then e.stage='new_inquiry' and e.held_count=1 and not e.fully_confirmed
      when 3 then e.booking_stage='confirmed' and e.fully_confirmed
      when 4 then e.booking_stage is null and e.stage='quote_sent'
      when 5 then e.booking_review and e.held_count=1
      when 6 then e.booking_review and e.held_count=1 and not e.fully_confirmed
      when 7 then e.booking_review and e.held_count=1
      when 8 then e.stage='lost' and e.booking_stage='pre_confirmed' and e.booking_review and e.legacy_review
      when 9 then e.manual_stage_unknown and e.legacy_review and e.booking_stage is null
      when 10 then e.stage='quote_sent' and not e.manual_stage_unknown and e.legacy_review
    end)<>10 then raise exception 'Legacy stages not recovered'; end if;
  if (select count(*) from public.crm_follow_ups w join fixture x on x.id=w.event_id where w.closed_by_event)<>9
    then raise exception 'Work unexpectedly changed'; end if;
end $$;
rollback to before_upgrade;
do $$
begin
  if exists(select from information_schema.columns where table_schema='public' and table_name='crm_events'
      and column_name='booking_stage')
    or (select count(*) from fixture join public.crm_events using(id) where stage='converted')<>8
    or (select count(*) from crm_private.booking_coverage c join fixture x on x.id=c.event_id where c.retired_at is null)<>8
    then raise exception 'Incomplete rollback'; end if;
end $$;
rollback;
