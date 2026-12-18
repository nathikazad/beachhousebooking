do $$
declare
  target uuid := (select d.target from date_upgrade d);
  saved uuid := (select (removed).id from crm_private.function_undo where event_id=target);
  legacy public.crm_functions;
  rejected_by text;
  linked uuid := (select id from public.crm_functions where event_id=target and position=1);
begin
  if exists (select from public.crm_functions where event_month is not null)
    or exists (select from crm_private.function_undo where (removed).event_month is not null)
    or (select body from prior_match) is distinct from crm_private.inquiry_matches('[{"phone":"+919850001238"}]')
    or (select crm_private.create_event(payload) from legacy_intake) is distinct from
       jsonb_build_object('event_id',target,'replayed',true)
  then raise exception 'Changed date, old match or receipt'; end if;

  -- Probe through the real wrapper. Leave the outstanding Undo intact for repeat startup.
  begin
    perform crm_private.change_function_with_choices(target,2,'restore',saved,null);
    if not exists (select from public.crm_functions f join public.crm_function_choices c on c.function_id=f.id
      where f.id=saved and f.event_id=target and f.position=4 and f.event_date is null and f.event_month is null
        and f.end_time='00:30' and c.stay_requested='yes' and c.venues=array['Blue House'])
    then raise exception 'Lost time-only snapshot or service choice'; end if;

    select * into strict legacy from public.crm_functions where event_id=target and position=2;
    perform crm_private.change_function(target,3,'edit',legacy.id,
      (to_jsonb(legacy)-'event_month') || '{"guest_count":12}');
    if not exists (select from public.crm_functions where id=legacy.id and start_time='18:15'
      and guest_count=12 and event_date is null and event_month is null)
    then raise exception 'Legacy time or edit lost'; end if;
    begin
      perform crm_private.change_function(target,4,'edit',legacy.id,
        (to_jsonb(legacy)-'event_month') || '{"start_time":"18:30"}');
      raise exception 'Changed a legacy time without an exact day';
    exception when check_violation then
      if sqlerrm <> 'Choose an exact day before entering a time' then raise; end if;
    end;
    -- An unchanged historical time passes the legacy guard. The month
    -- constraint independently prevents it from becoming a month-only slot.
    begin
      perform crm_private.change_function(target,4,'edit',legacy.id,
        to_jsonb(legacy) || '{"event_month":"2027-02"}');
      raise exception 'Assigned a month without clearing a legacy time';
    exception when check_violation then
      get stacked diagnostics rejected_by = constraint_name;
      if rejected_by is distinct from 'crm_function_month' then raise; end if;
    end;
    begin
      perform crm_private.change_function(target,4,'edit',linked,'{"name":"Wedding","event_month":"2027-02"}');
      raise exception 'Moved a booked function';
    exception when check_violation then
      if sqlerrm <> 'Function linked to Booking' then raise; end if;
    end;
    perform crm_private.change_function(target,4,'add',null,'{"name":"Brunch","event_month":"2028-02"}');
    if (select count(*) from public.crm_functions where event_id=target and event_month='2028-02')<>1
    then raise exception 'New function lost its month'; end if;
    raise exception 'Rollback date probes' using errcode='CR108';
  exception when sqlstate 'CR108' then null; end;
end $$;
