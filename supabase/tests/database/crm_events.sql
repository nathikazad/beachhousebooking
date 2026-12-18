begin;
create extension if not exists pgtap with schema extensions;
select plan(68);
select hasnt_column('public', 'crm_event_contacts', 'responsibilities', 'Only the relationship is recorded for a contact role');
select set_config('request.jwt.claims',jsonb_build_object('sub',
  (select auth_user_id from public.crm_staff order by id limit 1))::text,true);

create function pg_temp.wedding() returns jsonb language sql stable as $$
  select jsonb_build_object(
    'request_id','11111111-1111-4111-8111-111111111111',
    'owner_staff_id',public.crm_current_staff_id(),'received_on','2026-12-17','channel','call',
    'contacts','[{"key":"a","full_name":"Demo","phone":"+919876543210","is_primary":true,"relationship":"Bride"},
      {"key":"b","full_name":"Family","phone":"+919876543210","is_primary":false,"relationship":"Sibling"}]'::jsonb,
    'functions','[{"name":"Haldi","event_date":"2027-02-12"},{"name":"Wedding"}]'::jsonb)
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
select is((select count(*) from crm_people),0::bigint,'No orphan people');
select is((select count(*) from crm_events),0::bigint,'No event or retry claim');
select is((select count(*) from crm_event_history),0::bigint,'No history');
update crm_staff set active=false where id<>public.crm_current_staff_id();
select throws_ok($$select pg_temp.save(pg_temp.wedding() || jsonb_build_object('owner_staff_id',
  (select id from crm_staff where not active limit 1)))$$,'CR004','Inactive or missing assignment','Inactive owner');
update crm_staff set active=true where not active;
create temp table first_save as select (pg_temp.save(pg_temp.wedding())->>'event_id')::uuid as id;
select is((select count(*) from crm_follow_ups),0::bigint,'Skipping creates no tasks');
create function pg_temp.change(op text) returns integer language sql as $$
  select crm_private.change_follow_up(jsonb_build_object('operation',op,'request_id',gen_random_uuid(),
    'event_id',id,'revision',revision,'work_id',(select id from crm_follow_ups where completed_at is null limit 1),
    'item',case when op='add' then jsonb_build_object('task','Check menu','due_at',now()+interval '1 day') end))
    from crm_events where id=(select id from first_save)
$$;
select is(crm_private.legacy_task('call','Call about the menu'),'Call about the menu','Legacy text keeps the action once');
select is(crm_private.legacy_task('send_quote','Include DJ'),'Send quote · Include DJ','Legacy note retains its action');
select is(crm_private.legacy_task('visit',null),'Visit','Legacy task without a note');
select is(pg_temp.change('add'),2,'Add works without a recipient or action');
select is((select count(*) from crm_follow_ups),1::bigint,'One add creates one task');
update crm_follow_ups set assignee_staff_id=(select id from crm_staff where id<>public.crm_current_staff_id() limit 1);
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
    'existing_person_id',(select person_id from crm_event_contacts where is_primary)))))->>'event_id')::uuid as id;
select is((select budget_paise from crm_events join second_save using(id)),0::bigint,'Known zero');
select is((select count(distinct relationship) from crm_event_contacts where is_primary),2::bigint,'Distinct roles');
select is((select count(distinct person_id) from crm_event_contacts where is_primary),1::bigint,'Same person');
select throws_ok($$update crm_follow_ups set recipient_contact_id=(select id from crm_event_contacts
  where event_id=(select id from second_save)) where event_id=(select id from first_save)$$,
  '23503',null,'Recipient must belong to this event');
select is(pg_temp.change('delete'),3,'Deleting the last task leaves the event open');
select ok((select completed_at is null and deleted_by=public.crm_current_staff_id() and deleted_at is not null
  from crm_follow_ups),'Deleting is audited separately from completion');
select lives_ok($$update crm_staff set active=false where id<>public.crm_current_staff_id()$$,
  'Deleted tasks do not block deactivation');
select throws_ok($$select pg_temp.change('restore')$$,'CR004',null,'Cannot restore inactive assignments');
update crm_staff set active=true where not active;
select is(pg_temp.change('restore'),4,'Undo restores the same task');
select is(pg_temp.change('complete'),5,'Complete without a replacement');
select is((select count(*) from crm_follow_ups where completed_by=public.crm_current_staff_id()
  and completed_at is not null and not closed_by_event and deleted_at is null),1::bigint,'One actual completion');
select throws_ok($$update crm_staff set active=false where id=public.crm_current_staff_id()$$,
  '23514','Reassign outstanding work first','Cannot deactivate an open owner without reminders');
-- An older server must not acknowledge a legacy reminder it didn't write.
create function pg_temp.older_server() returns jsonb language sql stable as $$
  select pg_temp.wedding() || jsonb_build_object('request_id',gen_random_uuid(),
    'follow_ups',jsonb_build_array(jsonb_build_object('recipient_key','a','action','call',
      'assignee_staff_id',public.crm_current_staff_id(),'due_at','2099-12-17T18:00+05:30')))
$$;
select throws_ok($$select crm_private.create_event(pg_temp.older_server())$$,
  '22023','Refresh intake before saving','Reject old-server create');
select throws_ok($$select crm_private.add_inquiry((select id from first_save),5,pg_temp.older_server())$$,
  '22023','Refresh intake before saving','Reject old-server append');
select is((select count(*) from crm_events),2::bigint,'Rejected create leaves no event');
select is((select revision from crm_events join first_save using(id)),5,'Rejected append leaves no revision');
select is(crm_private.legacy_task('other', E'\t \n'),'Other','Blank historical Other falls back to its label');
select throws_ok($$select crm_private.change_follow_up(jsonb_build_object('operation','add','request_id',gen_random_uuid(),
  'event_id',id,'revision',revision,'item',jsonb_build_object('task',repeat('x',2001),'due_at',now()+interval '1 day')))
  from crm_events where id=(select id from first_save)$$,'22023',null,'Bound new task text without truncating old records');
select pg_temp.change('add');
select pg_temp.change('delete');
update crm_events set revision=revision+1 where id=(select id from first_save);
select throws_ok($$select pg_temp.change('restore')$$,'CR003',null,'Undo cannot adopt a later revision');
create function pg_temp.reopen(work uuid) returns integer language sql as $$
  select crm_private.change_follow_up(jsonb_build_object('operation','reopen','request_id',gen_random_uuid(),
    'event_id',id,'revision',revision,'work_id',work,'item',null))
    from crm_events where id=(select id from first_save)
$$;
create temp table checked as select id from crm_follow_ups
  where event_id=(select id from first_save) and completed_at is not null;
select is(pg_temp.reopen(id),9,'Unchecking reopens a completed reminder') from checked;
select ok((select completed_at is null and completed_by is null and deleted_at is null
  from crm_follow_ups join checked using(id)),'Reopening clears the completion');
select is((select count(*) from crm_event_history where kind='follow_up_reopened'
  and details->>'follow_up_id'=(select id::text from checked)),1::bigint,'Reopening is audited');
select throws_ok($$select pg_temp.reopen(id) from checked$$,'CR003',null,'Only completed work reopens');
update crm_follow_ups set completed_at=now(),completed_by=public.crm_current_staff_id(),closed_by_event=true
  where id=(select id from checked);
select throws_ok($$select pg_temp.reopen(id) from checked$$,'CR003',null,'Work closed with the event stays closed');
select throws_ok($$select crm_private.change_follow_up(jsonb_build_object('operation','reopen','request_id',gen_random_uuid(),
  'event_id',id,'revision',revision,'work_id',(select id from checked),'item','{}'::jsonb))
  from crm_events where id=(select id from first_save)$$,'22023',null,'Reopen takes no item');
select ok(not exists (select from information_schema.columns where table_schema='public'
  and table_name='crm_events' and column_name='next_promise'),'No next step storage');
select lives_ok($$select crm_private.save_event_pricing(id,revision,'{"budget_paise":500,"next_promise":"Old server"}')
  from crm_events where id=(select id from first_save)$$,'An older server can still send a next step');
select throws_ok($$select crm_private.save_event_pricing(id,revision,'{"next_promise":"Only a promise"}')
  from crm_events where id=(select id from first_save)$$,'22023',null,'A pricing edit still needs the budget answer');
-- Quote terms beyond the amount, GST, inclusions and deposit are retired.
select is((select column_default from information_schema.columns where table_schema='public'
  and table_name='crm_quote_versions' and column_name='extras'),'''[]''::jsonb',
  'New quote versions store no extras while older readers keep the column');
select lives_ok($$select crm_private.save_event_pricing(id,revision,jsonb_build_object('budget_paise',500,
  'quote',jsonb_build_object('amount_paise',100,'gst',null,'inclusions',null,'deposit_paise',50,'revision_note',null,
    'extras','[]'::jsonb,'deposit_terms','Old','other_terms','Old')))
  from crm_events where id=(select id from first_save)$$,'An older server can still send retired quote terms');
select is((select (deposit_paise,extras,deposit_terms,other_terms)::text from crm_quote_versions
  where event_id=(select id from first_save) order by created_at desc limit 1),'(50,[],,)',
  'The refundable deposit amount is kept and retired terms are not');

-- A scheduled visit can be deleted. It stays for receipts and history but is no longer open.
create function pg_temp.plan(op text, extra jsonb default '{}') returns jsonb language sql as $$
  select crm_private.change_appointment(jsonb_build_object('operation',op,'request_id',gen_random_uuid(),
    'event_id',(select id from first_save),'note',null) || extra)
$$;
create temp table planned as select (pg_temp.plan('schedule',jsonb_build_object('scheduled_at',
  to_char(now()+interval '2 days','YYYY-MM-DD"T"HH24:MI:SS"Z"')))->>'appointment_id')::uuid as id;
select lives_ok($$select pg_temp.plan('delete',jsonb_build_object('appointment_id',id,'version',1)) from planned$$,
  'Delete a scheduled visit');
select ok((select deleted_at is not null and deleted_by=public.crm_current_staff_id()
  from crm_visit_appointments join planned using(id)),'Deletion is attributed');
select is((select count(*) from crm_event_history where kind='visit_plan_deleted'
  and details->>'appointment_id'=(select id::text from planned)),1::bigint,'Deletion is audited');
select throws_ok($$select pg_temp.plan('delete',jsonb_build_object('appointment_id',id,'version',2)) from planned$$,
  'CR003',null,'A deleted visit cannot be changed again');
create temp table second_plan as select (pg_temp.plan('schedule',jsonb_build_object('scheduled_at',
  to_char(now()+interval '3 days','YYYY-MM-DD"T"HH24:MI:SS"Z"')))->>'appointment_id')::uuid as id;
select throws_ok($$select pg_temp.plan('delete',jsonb_build_object('appointment_id',id,'version',1,
  'scheduled_at','2099-01-01T00:00:00Z')) from second_plan$$,'22023',null,'Delete carries no time');
-- A logged visit can be deleted. Its number is never reused and a retry recovers.
create temp table logged as select (crm_private.record_visit((select id from first_save),gen_random_uuid(),
  now()-interval '1 hour',null)->>'visit_id')::uuid as id;
create temp table removal as select gen_random_uuid() as request_id;
create function pg_temp.delete_visit() returns jsonb language sql as $$
  select crm_private.delete_visit(jsonb_build_object('event_id',(select id from first_save),
    'request_id',(select request_id from removal),'visit_id',(select id from logged)))
$$;
select is(pg_temp.delete_visit()->'replayed','false'::jsonb,'Delete a logged visit');
select is(pg_temp.delete_visit()->'replayed','true'::jsonb,'A retried delete recovers its receipt');
select ok((select deleted_at is not null and deleted_by=public.crm_current_staff_id()
  from crm_visits join logged using(id)),'Visit deletion is attributed');
select is((select count(*) from crm_event_history where kind='visit_deleted'
  and details->>'visit_id'=(select id::text from logged)),1::bigint,'Visit deletion is audited once');
select throws_ok($$select crm_private.delete_visit(jsonb_build_object('event_id',(select id from first_save),
  'request_id',gen_random_uuid(),'visit_id',(select id from logged)))$$,'CR003',null,'A deleted visit stays deleted');
select ok((crm_private.record_visit((select id from first_save),gen_random_uuid(),now()-interval '1 minute',null)
  ->>'number')::integer > (select number from crm_visits join logged using(id)),'Deleted numbers are not reused');
select throws_ok($$select crm_private.delete_visit(jsonb_build_object('event_id',(select id from first_save),
  'request_id',gen_random_uuid(),'visit_id',(select id from logged),'note','x'))$$,'22023',null,'Delete takes only its IDs');
set constraints all immediate;
select * from finish();
rollback;
