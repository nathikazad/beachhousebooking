-- Notes belong to the record's separate revision-checked notes editor.
drop function crm_private.edit_pricing(uuid,integer,bigint,bigint,text,text);

create function crm_private.edit_pricing(
  target uuid, expected_revision integer, budget bigint, estimate bigint, promise text
) returns integer language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  previous public.crm_events;
  changed text[];
  result integer;
begin
  select * into previous from public.crm_events
    where id=target and revision=expected_revision for no key update;
  if not found then raise exception 'Reload event' using errcode='CR003'; end if;

  changed := array_remove(array[
    case when previous.budget_paise is distinct from budget then 'budget_paise' end,
    case when previous.estimate_paise is distinct from estimate then 'estimate_paise' end,
    case when previous.next_promise is distinct from promise then 'next_promise' end
  ], null);
  if cardinality(changed)=0 then return previous.revision; end if;

  update public.crm_events set budget_paise=budget, estimate_paise=estimate,
    next_promise=promise, revision=revision+1,
    updated_by=actor, updated_at=clock_timestamp()
    where id=target returning revision into result;
  insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
    values(target,actor,'pricing_edited',jsonb_build_object('revision',result,'fields',changed));
  return result;
end $$;
revoke all on function crm_private.edit_pricing(uuid,integer,bigint,bigint,text)
  from public, anon, authenticated, service_role;

-- Called only inside the parent inquiry transaction after it inserts or
-- locks and revises the event. Never replace an answer on an append.
create function crm_private.apply_inquiry_pricing(
  target uuid, budget bigint, estimate bigint, promise text, event_notes text
) returns void language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
begin
  update public.crm_events set
    budget_paise=coalesce(budget_paise,budget),
    estimate_paise=coalesce(estimate_paise,estimate),
    next_promise=coalesce(next_promise,promise),
    notes=coalesce(notes,event_notes)
  where id=target and updated_by=actor and (
    (budget_paise is null and budget is not null) or
    (estimate_paise is null and estimate is not null) or
    (next_promise is null and promise is not null) or
    (notes is null and event_notes is not null)
  );
end $$;
revoke all on function crm_private.apply_inquiry_pricing(uuid,bigint,bigint,text,text)
  from public, anon, authenticated, service_role;
