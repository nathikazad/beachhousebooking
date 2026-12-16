-- Working estimate for the whole event. Sent quote terms have a separate lifecycle.
alter table public.crm_events
  add column estimate_paise bigint check (estimate_paise between 0 and 9007199254740991),
  add column next_promise text;

create function crm_private.edit_pricing(
  target uuid, expected_revision integer, budget bigint, estimate bigint, promise text, event_notes text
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
    case when previous.next_promise is distinct from promise then 'next_promise' end,
    case when previous.notes is distinct from event_notes then 'notes' end
  ], null);
  if cardinality(changed)=0 then return previous.revision; end if;

  update public.crm_events set budget_paise=budget, estimate_paise=estimate,
    next_promise=promise, notes=event_notes, revision=revision+1,
    updated_by=actor, updated_at=clock_timestamp()
    where id=target returning revision into result;
  insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
    values(target,actor,'pricing_edited',jsonb_build_object('revision',result,'fields',changed));
  return result;
end $$;
revoke all on function crm_private.edit_pricing(uuid,integer,bigint,bigint,text,text)
  from public, anon, authenticated, service_role;
