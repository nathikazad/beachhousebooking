-- Retire three quote answers staff no longer use: optional extras, refundable
-- deposit terms and other terms. The refundable deposit amount stays. Past
-- "quote sent" history keeps the terms it recorded at the time.
--
-- Stage 1 of 2. New versions store no extras or terms, but the columns stay so
-- the app version still running during the deploy, and any tab opened before
-- it, can read quotes. A later migration drops them once those are gone.

create or replace function crm_private.save_event_pricing(target uuid, expected_revision integer, payload jsonb)
returns integer language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  previous public.crm_events;
  current_terms public.crm_quote_versions;
  item jsonb := payload->'quote';
  budget bigint := (payload->>'budget_paise')::bigint;
  changed text[];
  saved uuid;
  price bigint;
  result integer;
  intake boolean := expected_revision is null;
begin
  -- A server deployed before these changes still sends retired answers.
  payload := payload - 'next_promise';
  if jsonb_typeof(payload->'quote')='object' then
    payload := jsonb_set(payload,'{quote}',(payload->'quote') - array['extras','deposit_terms','other_terms']);
  end if;
  item := payload->'quote';
  select * into previous from public.crm_events where id=target for no key update;
  if not found or (intake and previous.updated_by<>actor)
    or (not intake and previous.revision<>expected_revision)
  then raise exception 'Reload event' using errcode='CR003'; end if;
  if jsonb_typeof(payload) is distinct from 'object'
    or payload - array['budget_paise','quote','confirm_quote'] <> '{}'
    or (not intake and not payload ? 'budget_paise')
  then raise exception 'Invalid pricing' using errcode='22023'; end if;
  if intake then
    budget := coalesce(previous.budget_paise,budget);
  end if;
  saved := previous.current_quote_version_id;
  price := previous.estimate_paise;
  if item is not null then
    if (intake and (saved is not null or previous.quote_needs_review))
      or (previous.quote_needs_review and payload->'confirm_quote' is distinct from 'true'::jsonb)
    then raise exception 'Review the event quote' using errcode='CR003'; end if;
    if jsonb_typeof(item) is distinct from 'object'
      or not item ?& array['amount_paise','gst','inclusions','deposit_paise','revision_note']
      or item - array['amount_paise','gst','inclusions','deposit_paise','revision_note'] <> '{}'
      or jsonb_typeof(item->'amount_paise') <> 'number'
      or jsonb_typeof(item->'deposit_paise') not in ('number','null')
    then raise exception 'Invalid quote' using errcode='22023'; end if;

    select * into current_terms from public.crm_quote_versions where id=saved and event_id=target;
    price := (item->>'amount_paise')::bigint;
    if saved is null or
      (current_terms.amount_paise,current_terms.gst,current_terms.inclusions,
       current_terms.deposit_paise,current_terms.revision_note)
      is distinct from
      (price,item->>'gst',item->>'inclusions',(item->>'deposit_paise')::bigint,item->>'revision_note')
    then
      insert into public.crm_quote_versions(event_id,amount_paise,gst,inclusions,
        deposit_paise,revision_note,actor_staff_id)
      values(target,price,item->>'gst',item->>'inclusions',
        (item->>'deposit_paise')::bigint,item->>'revision_note',actor)
      returning id into saved;
    end if;
  end if;

  changed := array_remove(array[
    case when previous.budget_paise is distinct from budget then 'budget_paise' end,
    case when previous.estimate_paise is distinct from price then 'estimate_paise' end
  ],null);
  if cardinality(changed)=0 and previous.current_quote_version_id is not distinct from saved
    then return previous.revision; end if;

  update public.crm_events set budget_paise=budget,
    current_quote_version_id=saved,estimate_paise=price,
    quote_needs_review=previous.quote_needs_review and saved is null,
    updated_by=actor,updated_at=case when intake then previous.updated_at else clock_timestamp() end,
    revision=case when intake then previous.revision else previous.revision+1 end
    where id=target returning revision into result;
  if saved is distinct from previous.current_quote_version_id and (not intake or result>1) then
    insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
      values(target,actor,'quote_edited',jsonb_build_object('revision',result,'fields',changed,
        'current_version_id',saved,'previous_version_id',previous.current_quote_version_id,
        'previous_estimate_paise',previous.estimate_paise,'amount_paise',price)
        || case when intake then '{"source":"inquiry"}'::jsonb else '{}'::jsonb end);
  elsif not intake then
    insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
      values(target,actor,'pricing_edited',jsonb_build_object('revision',result,'fields',changed));
  end if;
  return result;
end $$;

alter table public.crm_quote_versions alter column extras set default '[]'::jsonb;
