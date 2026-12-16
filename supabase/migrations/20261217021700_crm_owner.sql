-- A response can be lost even if a later handoff has already happened.
-- Keep the result scoped to this event and the verified editor.
create table crm_private.owner_receipts (
  event_id uuid not null references public.crm_events,
  actor_id uuid not null references public.crm_staff,
  request_id uuid not null,
  expected_revision integer not null,
  owner_id uuid not null references public.crm_staff,
  revision integer not null,
  primary key (event_id, actor_id, request_id)
);
alter table crm_private.owner_receipts enable row level security;
revoke all on crm_private.owner_receipts from public, anon, authenticated, service_role;

create function crm_private.change_owner(target uuid, expected integer, destination uuid, submission uuid)
returns integer language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  inquiry public.crm_events;
  receipt crm_private.owner_receipts;
  saved integer;
begin
  select * into inquiry from public.crm_events where id=target for no key update;
  if not found then raise exception 'Reload event' using errcode='CR003'; end if;

  select * into receipt from crm_private.owner_receipts
    where event_id=target and actor_id=actor and request_id=submission;
  if found then
    if receipt.expected_revision is distinct from expected or receipt.owner_id is distinct from destination then
      raise exception 'Changed retry' using errcode='CR002';
    end if;
    return receipt.revision;
  end if;
  if inquiry.revision is distinct from expected or inquiry.stage not in ('new_inquiry','quote_sent') then
    raise exception 'Reload event' using errcode='CR003';
  end if;

  saved := inquiry.revision;
  if inquiry.owner_staff_id is distinct from destination then
    update public.crm_events set owner_staff_id=crm_private.require_active(destination),
      updated_at=clock_timestamp(), updated_by=actor, revision=revision+1
      where id=target returning revision into saved;
    insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
      values(target,actor,'owner_changed',jsonb_build_object('previous_owner_staff_id',inquiry.owner_staff_id,
        'owner_staff_id',destination,'revision',saved));
  end if;
  insert into crm_private.owner_receipts(event_id,actor_id,request_id,expected_revision,owner_id,revision)
    values(target,actor,submission,expected,destination,saved);
  return saved;
end $$;
revoke all on function crm_private.change_owner(uuid,integer,uuid,uuid) from public, anon, authenticated, service_role;
