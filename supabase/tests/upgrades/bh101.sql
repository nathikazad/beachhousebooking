-- Disposable local upgrade only. Create through the actual previous functions.
select set_config('request.jwt.claims',jsonb_build_object('sub',
  (select auth_user_id from public.crm_staff where active order by id limit 1))::text,false);
create temp table examples (scenario text primary key, id uuid not null);
do $$
declare
  staff uuid := public.crm_current_staff_id();
  scenario text;
  target uuid;
  selected uuid;
  sent uuid := gen_random_uuid();
  loss uuid := gen_random_uuid();
  old_offer jsonb;
  item jsonb;
  fn public.crm_functions;
begin
  foreach scenario in array array['selected','zero','ambiguous','missing','different','unselected'] loop
    target := (crm_private.create_event(jsonb_build_object(
      'request_id',gen_random_uuid(),'owner_staff_id',staff,'received_on','2026-11-08',
      'channel','call','budget_paise',9500000,
      'contacts','[{"key":"a","full_name":"Upgrade fixture","phone":"+919850001234","is_primary":true}]'::jsonb,
      'functions','[{"name":"Ceremony"},{"name":"Dinner"},{"name":"Lunch"},{"name":"Welcome"}]'::jsonb,
      'follow_ups',jsonb_build_array(jsonb_build_object('recipient_key','a','action','call',
        'assignee_staff_id',staff,'due_at','2027-12-18T10:05+05:30'))))->>'event_id')::uuid;
    insert into examples values(scenario,target);
    if scenario='missing' then continue; end if;
    if scenario='zero' then
      update public.crm_events set estimate_paise=0 where id=target;
      continue;
    end if;
    item := jsonb_build_object('option_id',gen_random_uuid(),'name','First','amount_paise',12000000,
      'gst','included','inclusions','Fixture services','deposit_paise',125,'deposit_terms','Refund next day',
      'extras','[{"name":"DJ","price_paise":5000},{"name":"Valet","price_paise":null}]'::jsonb,
      'revision_note','Fixture internal');
    perform crm_private.append_quote(target,item,true);
    if scenario='different' then
      update public.crm_events set estimate_paise=13000000 where id=target;
      continue;
    end if;
    if scenario='unselected' then continue; end if;
    item := item || jsonb_build_object('option_id',gen_random_uuid(),'name','Second','gst','extra_18');
    selected := (crm_private.append_quote(target,item,true)).id;
    if scenario='ambiguous' then
      update public.crm_events set estimate_paise=12000000 where id=target;
      continue;
    end if;
    perform crm_private.append_quote(target,item || '{"amount_paise":14000000}',false);
    update public.crm_events set current_quote_version_id=selected,estimate_paise=12000000,
      stage='quote_sent',revision=4 where id=target;
    old_offer := item - 'revision_note' || jsonb_build_object('version_id',selected);
    insert into public.crm_event_history(id,event_id,actor_staff_id,occurred_at,kind,details)
      values(sent,target,staff,'2026-11-09T10:00+05:30','quote_sent',
        jsonb_build_object('revision',2,'quote_id',sent,'amount_paise',12000000,'snapshot',old_offer,
          'terms',E'Option · Second\nTax · 18% GST extra\nIncludes · Fixture services')),
        (loss,target,staff,'2026-11-10T10:00+05:30','quote_declined',
          jsonb_build_object('revision',3,'quote_id',sent,'stage','lost','amount_paise',12000000)),
        (gen_random_uuid(),target,staff,'2026-11-11T10:00+05:30','inquiry_reopened',
          jsonb_build_object('revision',4,'loss_id',loss,'stage','quote_sent','follow_up_id',
            (select id from public.crm_follow_ups where event_id=target)));
    for fn in select * from public.crm_functions where event_id=target loop
      perform crm_private.write_function_choices(target,fn.id,jsonb_build_object(
        'venues','["Blue House","Daffodil"]'::jsonb,'dj',null,'kitchen',null,'valet',null,'beach_setup',null,
        'stay_requested',(array['yes','no','unsure',null])[fn.position],'service_notes','Preserve this'));
      perform crm_private.write_function_stays(target,fn.id,
        '[{"property":"Synthetic villa","guest_count":2,"arrival_date":"2027-01-03","arrival_time":"12:30",
           "departure_date":"2027-01-04","departure_time":"09:00","notes":"Fixture only"},{"guest_count":0}]');
    end loop;
    perform crm_private.change_function_with_choices(target,4,'delete',
      (select id from public.crm_functions where event_id=target and position=1),null);
  end loop;
end $$;

-- Independent typed copies in the rehearsal connection survive rollback
-- and the ordinary ledger deployment. Never print a copied row.
create temp table old_option as table public.crm_quote_options;
create temp table old_version as table public.crm_quote_versions;
create temp table old_stay as table public.crm_stays;
create temp table old_function_undo as table crm_private.function_undo;
create temp table old_undo as select event_id,revision,(removed).id as function_id,stays
  from crm_private.function_undo where stays is not null;
create temp table old_event as select id,estimate_paise,current_quote_version_id,budget_paise,
  current_quote_version_id is null and exists
    (select from public.crm_quote_options o where o.event_id=e.id) as needs_review
  from public.crm_events e where e.estimate_paise is not null or exists
    (select from public.crm_quote_options o where o.event_id=e.id);
create temp table old_history as table public.crm_event_history;
create temp table old_choices as table public.crm_function_choices;
create temp table old_events as table public.crm_events;
