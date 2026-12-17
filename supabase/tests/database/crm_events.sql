begin;
create extension if not exists pgtap with schema extensions;
select plan(29);
select hasnt_column('public', 'crm_event_contacts', 'responsibilities', 'Only the relationship is recorded for a contact role');
select set_config('request.jwt.claims',jsonb_build_object('sub',
  (select auth_user_id from public.crm_staff order by id limit 1))::text,true);

create function pg_temp.wedding() returns jsonb language sql stable as $$
  select jsonb_build_object(
    'request_id','11111111-1111-4111-8111-111111111111',
    'owner_staff_id',public.crm_current_staff_id(),'received_on','2026-12-17','channel','call',
    'contacts','[{"key":"a","full_name":"Demo","phone":"+919876543210","is_primary":true,"relationship":"Bride"},
      {"key":"b","full_name":"Family","phone":"+919876543210","is_primary":false,"relationship":"Sibling"}]'::jsonb,
    'functions','[{"name":"Haldi","event_date":"2027-02-12"},{"name":"Wedding"}]'::jsonb,
    'follow_ups',jsonb_build_array(
      jsonb_build_object('recipient_key','a','action','call','due_at','2026-12-18T00:05+05:30',
                         'assignee_staff_id',public.crm_current_staff_id()),
      jsonb_build_object('recipient_key','b','action','send_quote','due_at','2026-12-19T10:00+05:30',
                         'assignee_staff_id',(select id from public.crm_staff order by id desc limit 1))))
$$;

-- Force the same deferred checks as COMMIT inside a recoverable subtransaction.
create function pg_temp.save(input jsonb) returns jsonb language plpgsql as $$
declare result jsonb;
begin
  result := crm_private.create_event(input);
  set constraints all immediate;
  set constraints all deferred;
  return result;
end $$;
select throws_ok($$select pg_temp.save(pg_temp.wedding() - 'owner_staff_id')$$,'23502',null,'Missing owner');
select throws_ok($$select pg_temp.save(pg_temp.wedding() || jsonb_build_object('owner_staff_id',gen_random_uuid()))$$,
  '23503',null,'Unknown owner');
select throws_ok($$select pg_temp.save(jsonb_set(pg_temp.wedding(),'{contacts,1,phone}','"123"'))$$,
  '23514',null,'Invalid second phone');
select throws_ok($$select pg_temp.save(pg_temp.wedding() #- '{contacts,1,phone}')$$,'23502',null,'Missing second phone');
select throws_ok($$select pg_temp.save(jsonb_set(pg_temp.wedding(),'{contacts,0,is_primary}','false'))$$,
  '23514','Primary contact and function required','Missing primary');
select throws_ok($$select pg_temp.save(jsonb_set(pg_temp.wedding(),'{contacts,1,is_primary}','true'))$$,
  '23505',null,'Two primaries');
select throws_ok($$select pg_temp.save(pg_temp.wedding() - 'functions')$$,'23514','Primary contact and function required','Missing functions');
select throws_ok($$select pg_temp.save(pg_temp.wedding() - 'follow_ups')$$,'CR001',null,'Missing follow-up');
select throws_ok($$select pg_temp.save(jsonb_set(pg_temp.wedding(),'{follow_ups,1,recipient_key}','"unknown"'))$$,
  '23502',null,'Late failure');
select is((select count(*) from crm_people),0::bigint,'No orphan people');
select is((select count(*) from crm_events),0::bigint,'No event or retry claim');
select is((select count(*) from crm_event_history),0::bigint,'No history');
update crm_staff set active=false where id<>public.crm_current_staff_id();
select throws_ok($$select pg_temp.save(pg_temp.wedding() || jsonb_build_object('owner_staff_id',
  (select id from crm_staff where not active limit 1)))$$,'CR004','Inactive or missing assignment','Inactive owner');
select throws_ok($$select pg_temp.save(pg_temp.wedding())$$,'CR004','Inactive or missing assignment','Inactive assignee');
update crm_staff set active=true where not active;
create temp table first_save as select (pg_temp.save(pg_temp.wedding())->>'event_id')::uuid as id;
select throws_ok($$update crm_staff set active=false where id<>public.crm_current_staff_id()$$,
  '23514','Reassign outstanding work first','Cannot deactivate assigned staff');
select is(pg_temp.save(pg_temp.wedding()),jsonb_build_object('event_id',id,'replayed',true),'Retry returns original') from first_save;
select throws_ok($$select pg_temp.save(pg_temp.wedding() || '{"notes":"changed"}')$$,'CR002',null,'Changed retry');
select is((select count(*) from crm_functions),2::bigint,'Wedding functions saved once');
select is((select count(*) from crm_people),2::bigint,'Two people share a phone');
select is((select budget_paise from crm_events),null::bigint,'Unknown budget');
select is((select count(*) from crm_event_history where kind='created'),1::bigint,'Single creation entry');

create temp table second_save as select (pg_temp.save(pg_temp.wedding() || jsonb_build_object(
  'request_id',gen_random_uuid(),'budget_paise',0,
  'contacts',jsonb_build_array(jsonb_build_object('key','a','is_primary',true,'relationship','Planner',
    'existing_person_id',(select person_id from crm_event_contacts where is_primary))),
  'follow_ups',jsonb_build_array(pg_temp.wedding()#>'{follow_ups,0}')))->>'event_id')::uuid as id;
select is((select budget_paise from crm_events join second_save using(id)),0::bigint,'Known zero');
select is((select count(distinct relationship) from crm_event_contacts where is_primary),2::bigint,'Distinct roles');
select is((select count(distinct person_id) from crm_event_contacts where is_primary),1::bigint,'Same person');
select throws_ok($$update crm_follow_ups set recipient_contact_id=(select id from crm_event_contacts
  where event_id=(select id from second_save)) where event_id=(select id from first_save)$$,
  '23503',null,'Recipient must belong to this event');
select throws_ok($$do $block$ begin delete from crm_follow_ups; set constraints all immediate; end $block$ $$,
  'CR001',null,'Deferred guard even on direct delete');
select lives_ok($$select crm_private.complete_follow_up(event_id,id,jsonb_build_object(
  'recipient_contact_id',recipient_contact_id,'assignee_staff_id',assignee_staff_id,'action','visit',
  'due_at','2027-01-01T10:00+05:30')) from crm_follow_ups where event_id=(select id from second_save)$$,
  'Replace last reminder atomically');
-- Isolate the owner condition, moving all open reminders to the other rep.
update crm_follow_ups set assignee_staff_id=(select id from crm_staff where id<>public.crm_current_staff_id() limit 1)
 where completed_at is null;
select throws_ok($$update crm_staff set active=false where id=public.crm_current_staff_id()$$,
  '23514','Reassign outstanding work first','Cannot deactivate an open owner without reminders');
set constraints all immediate;
select * from finish();
rollback;
