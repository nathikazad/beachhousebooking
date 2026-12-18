-- Worktree-only fixtures created through the previous release's routines.
create temp table legacy_intake as select jsonb_build_object(
  'request_id',gen_random_uuid(),'owner_staff_id',public.crm_current_staff_id(),
  'received_on','2026-12-18','channel','call',
  'contacts','[{"key":"a","full_name":"Date upgrade","phone":"+919850001238","is_primary":true}]'::jsonb,
  'functions','[
    {"name":"Wedding","event_date":"2027-02-14","start_time":"16:00","end_time":"21:00"},
    {"name":"Reception","start_time":"18:15"},
    {"name":"Haldi"},
    {"name":"Mehendi","end_time":"00:30"}
  ]'::jsonb) as payload;
create temp table date_upgrade as
  select (crm_private.create_event(payload)->>'event_id')::uuid as target from legacy_intake;
do $$
declare
  target uuid := (select d.target from date_upgrade d);
  selected uuid := (select id from public.crm_functions where event_id=target and position=4);
  booking bigint := (select min(id) from public.bookings);
begin
  perform crm_private.write_function_choices(target,selected,
    '{"venues":["Blue House"],"dj":null,"kitchen":null,"valet":null,"beach_setup":null,"stay_requested":"yes"}');
  perform crm_private.change_function_with_choices(target,1,'delete',selected,null);
  insert into crm_private.booking_references
    (booking_id,event_id,verified_status,verified_by,details_hash,previous_stage,revision)
    values(booking,target,'confirmed',public.crm_current_staff_id(),'fixture','new_inquiry',1);
  insert into crm_private.booking_coverage(event_id,booking_id,function_id,function_name)
    select event_id,booking,id,name from public.crm_functions where event_id=target and position=1;
end $$;
-- Allow the repeated container restarts to finish without expiring test Undo.
update crm_private.function_undo set expires_at=now()+interval '1 hour';
create temp table prior_functions as select to_jsonb(f) as body from public.crm_functions f;
create temp table prior_undo as select to_jsonb(u) as body from crm_private.function_undo u;
create temp table prior_coverage as table crm_private.booking_coverage;
create temp table prior_references as table crm_private.booking_references;
create temp table prior_match as select crm_private.inquiry_matches('[{"phone":"+919850001238"}]') as body;
create temp table prior_history as table public.crm_event_history;
