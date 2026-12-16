-- The pointer, event and exact list projection must agree, even if an old
-- pricing client attempts to change the amount behind a selected package.
alter table public.crm_events
  add column current_quote_version_id uuid,
  add constraint crm_current_quote_price check (current_quote_version_id is null or estimate_paise is not null),
  add constraint crm_current_quote foreign key (id,current_quote_version_id,estimate_paise)
    references public.crm_quote_versions(event_id,id,amount_paise);

-- When a simple estimate becomes a detailed package, keep the original
-- amount as the first version. The actor records the conversion now.
create function crm_private.keep_estimate(target uuid, package uuid, amount bigint)
returns public.crm_quote_versions language sql set search_path = '' as $$
  select * from crm_private.append_quote(target,jsonb_build_object(
    'option_id',package,'name','Original estimate','amount_paise',amount,'gst',null,
    'inclusions',null,'extras','[]'::jsonb,'deposit_paise',null,'deposit_terms',null,'revision_note',null),true)
$$;
revoke all on function crm_private.keep_estimate(uuid,uuid,bigint) from public, anon, authenticated, service_role;

-- Called in the same transaction as creation or appending a matched inquiry.
-- Preserve any existing offer. Newly supplied options then become alternatives.
create function crm_private.add_inquiry_quotes(target uuid, book jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  previous public.crm_events;
  item jsonb;
  added public.crm_quote_versions;
  chosen public.crm_quote_versions;
begin
  select * into strict previous from public.crm_events where id=target for no key update;
  for item in select value from jsonb_array_elements(book->'options') loop
    added := crm_private.append_quote(target,item,true);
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
end $$;
revoke all on function crm_private.add_inquiry_quotes(uuid,jsonb) from public, anon, authenticated, service_role;

-- A budget edit commits all changed packages and private pricing answers once.
create function crm_private.edit_quote_pricing(target uuid, expected_revision integer, payload jsonb)
returns integer language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  previous public.crm_events;
  item jsonb;
  saved public.crm_quote_versions;
  chosen public.crm_quote_versions;
  changed uuid[] := '{}';
  old_id uuid;
  budget bigint := (payload->>'budget_paise')::bigint;
  promise text := payload->>'next_promise';
  result integer;
begin
  select * into previous from public.crm_events where id=target and revision=expected_revision for no key update;
  if not found then raise exception 'Reload event' using errcode='CR003'; end if;

  if previous.current_quote_version_id is null and previous.estimate_paise is not null then
    perform crm_private.keep_estimate(target,(payload->'quotes'->'options'->0->>'option_id')::uuid,previous.estimate_paise);
  end if;
  for item in select value from jsonb_array_elements(payload->'quotes'->'options') loop
    select id into old_id from public.crm_quote_versions
      where event_id=target and option_id=(item->>'option_id')::uuid order by version desc limit 1;
    saved := crm_private.append_quote(target,item,false);
    if old_id is distinct from saved.id then changed := array_append(changed,saved.id); end if;
    if saved.option_id=(payload->'quotes'->>'current_option_id')::uuid then chosen := saved; end if;
  end loop;
  if chosen.id is null or chosen.amount_paise is distinct from (payload->>'estimate_paise')::bigint then
    raise exception 'Check selected quote' using errcode='22023';
  end if;
  if cardinality(changed)=0 and previous.current_quote_version_id=chosen.id
    and (previous.budget_paise,previous.next_promise)
      is not distinct from (budget,promise) then return previous.revision; end if;

  update public.crm_events set current_quote_version_id=chosen.id,estimate_paise=chosen.amount_paise,
    budget_paise=budget,next_promise=promise,
    updated_by=actor,updated_at=clock_timestamp(),revision=revision+1
    where id=target returning revision into result;
  insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
    values(target,actor,'quote_edited',jsonb_build_object('revision',result,
      'version_ids',changed,'current_version_id',chosen.id,'previous_version_id',previous.current_quote_version_id,
      'previous_estimate_paise',previous.estimate_paise,'amount_paise',chosen.amount_paise));
  return result;
end $$;
revoke all on function crm_private.edit_quote_pricing(uuid,integer,jsonb) from public, anon, authenticated, service_role;
