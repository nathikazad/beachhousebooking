do $$
declare
  target uuid;
  removed_id uuid;
  proposal jsonb := '{"budget_paise":9500000,"next_promise":null,"quote":{"amount_paise":0,"gst":null,
    "inclusions":null,"extras":[],"deposit_paise":null,"deposit_terms":null,"other_terms":null,"revision_note":null}}';
begin
  if to_regclass('public.crm_stays') is not null or to_regclass('public.crm_quote_options') is not null
    or (select count(*) from public.crm_quote_versions) <> 9
    or (select count(*) from public.crm_quote_versions where imported_estimate and actor_staff_id is null) <> 2
    or (select count(*) from public.crm_events where quote_needs_review) <> 3
    or exists (
      select from examples s join public.crm_events e using(id)
      join old_events o using(id)
      where e.budget_paise is distinct from o.budget_paise or e.revision<>o.revision or e.stage<>o.stage
        or e.quote_needs_review<>(s.scenario in ('ambiguous','different','unselected'))
        or (s.scenario='selected' and e.current_quote_version_id is distinct from o.current_quote_version_id)
        or (s.scenario='zero' and (e.estimate_paise is distinct from 0 or e.current_quote_version_id is null))
        or (s.scenario not in ('zero','selected') and
          (e.current_quote_version_id is not null or e.estimate_paise is not null))
    ) or exists (
      select from unnest(array['anon','authenticated','service_role']) r
        where has_table_privilege(r,'crm_private.bh101_recovery','select,insert,update,delete,truncate')
    )
  then raise exception 'Unexpected reconciled quotes or recovery access'; end if;

  -- Roll these probes back inside the check so that the real restart
  -- sees exactly the migrated data, including the outstanding Undo.
  begin
    select id into strict target from examples where scenario='ambiguous';
    begin
      perform crm_private.save_event_pricing(target,null,proposal);
      raise exception 'A matched inquiry replaced an unresolved offer';
    exception when sqlstate 'CR003' then null; end;
    begin
      perform crm_private.save_event_pricing(target,1,proposal);
      raise exception 'Missing explicit staff review';
    exception when sqlstate 'CR003' then null; end;
    perform crm_private.save_event_pricing(target,1,proposal || '{"confirm_quote":true}');
    if not exists(select from public.crm_events where id=target and estimate_paise=0
      and current_quote_version_id is not null and not quote_needs_review and revision=2)
      then raise exception 'Missing confirmed resolution'; end if;

    select id into strict target from examples where scenario='selected';
    select (removed).id into strict removed_id from crm_private.function_undo where event_id=target;
    perform crm_private.change_function_with_choices(target,5,'restore',removed_id,null);
    if not exists (select from public.crm_function_choices where function_id=removed_id
      and stay_requested='yes' and venues=array['Blue House','Daffodil'])
      then raise exception 'Venue or overnight answer lost on Undo'; end if;
    raise exception 'Rollback probes' using errcode='CR102';
  exception when sqlstate 'CR102' then null; end;
end $$;
