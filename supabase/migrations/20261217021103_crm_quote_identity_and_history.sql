-- The event lock serializes positions and versions. Compare only the terms
-- accepted by this command, independent of version metadata or future columns.
create or replace function crm_private.append_quote(target uuid, item jsonb, adding_only boolean)
returns public.crm_quote_versions language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  package uuid := (item->>'option_id')::uuid;
  previous public.crm_quote_versions;
  result public.crm_quote_versions;
begin
  perform 1 from public.crm_events where id=target for no key update;
  if not found then raise exception 'Reload event' using errcode='CR003'; end if;

  select * into previous from public.crm_quote_versions
    where event_id=target and option_id=package order by version desc limit 1;
  if not found then
    insert into public.crm_quote_options(id,event_id,position)
      select package,target,coalesce(max(position),0)+1 from public.crm_quote_options where event_id=target;
  elsif adding_only then
    raise exception 'Option already exists' using errcode='22023';
  elsif (previous.name,previous.amount_paise,previous.gst,previous.inclusions,previous.extras,
         previous.deposit_paise,previous.deposit_terms,previous.revision_note)
    is not distinct from
        (item->>'name',(item->>'amount_paise')::bigint,item->>'gst',item->>'inclusions',item->'extras',
         (item->>'deposit_paise')::bigint,item->>'deposit_terms',item->>'revision_note') then
    return previous;
  end if;

  insert into public.crm_quote_versions(event_id,option_id,version,name,amount_paise,gst,
    inclusions,extras,deposit_paise,deposit_terms,revision_note,actor_staff_id)
  values(target,package,coalesce(previous.version,0)+1,item->>'name',(item->>'amount_paise')::bigint,
    item->>'gst',item->>'inclusions',item->'extras',(item->>'deposit_paise')::bigint,
    item->>'deposit_terms',item->>'revision_note',actor)
  returning * into result;
  return result;
end $$;
revoke all on function crm_private.append_quote(uuid,jsonb,boolean) from public, anon, authenticated, service_role;

create or replace function crm_private.edit_quote_pricing(target uuid, expected_revision integer, payload jsonb)
returns integer language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  previous public.crm_events;
  options jsonb := payload->'quotes'->'options';
  estimate_option uuid := (payload->>'estimate_option_id')::uuid;
  item jsonb;
  saved public.crm_quote_versions;
  chosen public.crm_quote_versions;
  changed uuid[] := '{}';
  pricing_fields text[];
  old_id uuid;
  budget bigint := (payload->>'budget_paise')::bigint;
  promise text := payload->>'next_promise';
  result integer;
begin
  select * into previous from public.crm_events where id=target and revision=expected_revision for no key update;
  if not found then raise exception 'Reload event' using errcode='CR003'; end if;

  -- An alternative can be first or current without continuing the estimate.
  if estimate_option is not null and not exists (
    select 1 from jsonb_array_elements(options) where (value->>'option_id')::uuid=estimate_option
  ) then
    raise exception 'Check original estimate option' using errcode='22023';
  end if;
  if previous.current_quote_version_id is null and previous.estimate_paise is not null then
    saved := crm_private.keep_estimate(target,coalesce(estimate_option,gen_random_uuid()),previous.estimate_paise);
    changed := array_append(changed,saved.id);
  end if;
  for item in select value from jsonb_array_elements(options) loop
    select id into old_id from public.crm_quote_versions
      where event_id=target and option_id=(item->>'option_id')::uuid order by version desc limit 1;
    saved := crm_private.append_quote(target,item,false);
    if old_id is distinct from saved.id then changed := array_append(changed,saved.id); end if;
    if saved.option_id=(payload->'quotes'->>'current_option_id')::uuid then chosen := saved; end if;
  end loop;
  if chosen.id is null or chosen.amount_paise is distinct from (payload->>'estimate_paise')::bigint then
    raise exception 'Check selected quote' using errcode='22023';
  end if;
  if cardinality(changed)=0 and previous.current_quote_version_id=chosen.id then
    return crm_private.edit_pricing(target,expected_revision,budget,chosen.amount_paise,promise);
  end if;

  pricing_fields := array_remove(array[
    case when previous.budget_paise is distinct from budget then 'budget_paise' end,
    case when previous.estimate_paise is distinct from chosen.amount_paise then 'estimate_paise' end,
    case when previous.next_promise is distinct from promise then 'next_promise' end
  ], null);
  update public.crm_events set current_quote_version_id=chosen.id,estimate_paise=chosen.amount_paise,
    budget_paise=budget,next_promise=promise,
    updated_by=actor,updated_at=clock_timestamp(),revision=revision+1
    where id=target returning revision into result;
  insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
    values(target,actor,'quote_edited',jsonb_build_object('revision',result,'fields',pricing_fields,
      'version_ids',changed,'current_version_id',chosen.id,'previous_version_id',previous.current_quote_version_id,
      'previous_estimate_paise',previous.estimate_paise,'amount_paise',chosen.amount_paise));
  return result;
end $$;
revoke all on function crm_private.edit_quote_pricing(uuid,integer,jsonb) from public, anon, authenticated, service_role;

-- Intake already owns the revision and skips receipt replays. Only the
-- submitted alternatives belong to the inquiry, even when we also have to
-- convert an earlier plain estimate to keep it current.
create or replace function crm_private.add_inquiry_quotes(target uuid, book jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  previous public.crm_events;
  item jsonb;
  added public.crm_quote_versions;
  chosen public.crm_quote_versions;
  incoming uuid[] := '{}';
begin
  select * into strict previous from public.crm_events where id=target for no key update;
  for item in select value from jsonb_array_elements(book->'options') loop
    added := crm_private.append_quote(target,item,true);
    incoming := array_append(incoming,added.id);
    if added.option_id=(book->>'current_option_id')::uuid then chosen := added; end if;
  end loop;
  if chosen.id is null then raise exception 'Select an option' using errcode='22023'; end if;
  if previous.current_quote_version_id is null then
    if previous.estimate_paise is not null then
      chosen := crm_private.keep_estimate(target,gen_random_uuid(),previous.estimate_paise);
    end if;
    update public.crm_events set current_quote_version_id=chosen.id, estimate_paise=chosen.amount_paise
      where id=target;
  end if;
  if previous.revision > 1 then
    insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
      values(target,actor,'quote_edited',jsonb_build_object(
        'revision',previous.revision,'source','inquiry','version_ids',incoming,
        'previous_version_id',previous.current_quote_version_id,
        'current_version_id',coalesce(previous.current_quote_version_id,chosen.id)));
  end if;
end $$;
revoke all on function crm_private.add_inquiry_quotes(uuid,jsonb) from public, anon, authenticated, service_role;
