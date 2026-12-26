-- BH-111. Append-only offers and their corrections share the existing staff
-- policy, author, amount and immutability trigger. Leave all old rows intact.
alter table public.crm_quote_versions
  add column title text,
  add column notes text,
  add column previous_version_id uuid,
  add column request_id uuid,
  add column event_revision integer,
  add constraint crm_quote_identity unique (event_id,id),
  add constraint crm_quote_previous foreign key (event_id,previous_version_id)
    references public.crm_quote_versions(event_id,id),
  add constraint crm_quote_one_correction unique (previous_version_id),
  add constraint crm_quote_save_receipt unique (actor_staff_id,request_id),
  add constraint crm_quote_shape check (
    (title is null and notes is null and previous_version_id is null
      and request_id is null and event_revision is null)
    or (title is not null and btrim(title) <> '' and actor_staff_id is not null
      and event_revision is not null and event_revision > 1 and request_id is not null
      and previous_version_id is distinct from id)
  );

-- An old deployment can continue serving its own records during rollout.
-- Once an event has independent offers, an old writer must not silently
-- move its legacy pointer. Budget-only edits are unaffected.
create function crm_private.guard_legacy_quote() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.current_quote_version_id is distinct from old.current_quote_version_id
    and exists (select from public.crm_quote_versions where event_id=new.id and title is not null)
  then raise exception 'Reload quotes' using errcode='CR003'; end if;
  return new;
end $$;
revoke all on function crm_private.guard_legacy_quote() from public, anon, authenticated, service_role;
create trigger crm_guard_legacy_quote before update of current_quote_version_id on public.crm_events
  for each row execute function crm_private.guard_legacy_quote();

-- During a rolling deploy an old server may still resolve the legacy
-- pointer after a correction. Abort its transaction, including the stage
-- update, without changing previously recorded shares.
create function crm_private.guard_corrected_share() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select from public.crm_quote_versions
             where event_id=new.event_id
               and previous_version_id=(new.details->'snapshot'->>'version_id')::uuid)
  then raise exception 'Reload quotes' using errcode='CR003'; end if;
  return new;
end $$;
revoke all on function crm_private.guard_corrected_share() from public, anon, authenticated, service_role;
create trigger crm_guard_corrected_share before insert on public.crm_event_history
  for each row when (new.kind='quote_sent') execute function crm_private.guard_corrected_share();
