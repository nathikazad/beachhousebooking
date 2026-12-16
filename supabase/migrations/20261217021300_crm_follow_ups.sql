-- Keep BH-31's outstanding predicate (completed_at is null) for every caller.
-- A step retired by a stage decision is not a successful call or visit.
alter table public.crm_follow_ups add column closed_by_event boolean not null default false
  check (not closed_by_event or completed_at is not null);

create function crm_private.close_event_work() returns trigger
language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  retired uuid[];
begin
  with closed as (
    update public.crm_follow_ups
      set completed_at=clock_timestamp(), completed_by=actor, closed_by_event=true
      where event_id=new.id and completed_at is null returning id
  ) select array_agg(id order by id) into retired from closed;
  if retired is not null then
    insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
      values(new.id,actor,'follow_ups_closed',jsonb_build_object(
        'follow_up_ids',retired,'stage',new.stage,'revision',new.revision));
  end if;
  return new;
end $$;
revoke all on function crm_private.close_event_work() from public, anon, authenticated, service_role;
create trigger crm_close_event_work after update of stage on public.crm_events
  for each row when (old.stage in ('new_inquiry','quote_sent') and new.stage in ('lost','converted'))
  execute function crm_private.close_event_work();

-- Retain a receipt even if the task has since been edited again. No customer
-- text or duplicate timeline entry is needed to answer a lost response.
create table crm_private.follow_up_receipts (
  event_id uuid not null references public.crm_events,
  actor_id uuid not null references public.crm_staff,
  request_id uuid not null,
  fingerprint bytea not null,
  revision integer not null,
  primary key (event_id,actor_id,request_id)
);
alter table crm_private.follow_up_receipts enable row level security;
revoke all on crm_private.follow_up_receipts from public, anon, authenticated, service_role;

create function crm_private.change_follow_up(command jsonb) returns integer
language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  target uuid := (command->>'event_id')::uuid;
  submission uuid := (command->>'request_id')::uuid;
  digest bytea := sha256(convert_to(command::text,'UTF8'));
  receipt crm_private.follow_up_receipts;
  inquiry public.crm_events;
  operation text := command->>'operation';
  work uuid := (command->>'work_id')::uuid;
  item jsonb := nullif(command->'item','null'::jsonb);
  recipient uuid := (item->>'recipient_contact_id')::uuid;
  previous public.crm_follow_ups;
  current_work public.crm_follow_ups;
  activity text;
begin
  select * into inquiry from public.crm_events where id=target for no key update;
  if not found then raise exception 'Reload event' using errcode='CR003'; end if;

  select * into receipt from crm_private.follow_up_receipts
    where event_id=target and actor_id=actor and request_id=submission;
  if found then
    if receipt.fingerprint <> digest then raise exception 'Changed retry' using errcode='CR002'; end if;
    return receipt.revision;
  end if;
  if inquiry.stage not in ('new_inquiry','quote_sent')
    or inquiry.revision is distinct from (command->>'revision')::integer
  then raise exception 'Reload event' using errcode='CR003'; end if;

  if operation='complete' then
    -- Owns the last-step check, optional replacement, revision and history.
    perform crm_private.complete_follow_up(target,work,item);
  else
    if item is null or (item->>'due_at') !~ '(Z|[+-][0-9]{2}:[0-9]{2})$' then
      raise exception 'Reminder requires a time zone' using errcode='22023';
    end if;
    if operation='add' and work is null then
      work := crm_private.add_follow_up(target,recipient,item,actor);
      activity := 'follow_up_added';
    elsif operation='edit' then
      select * into previous from public.crm_follow_ups
        where event_id=target and id=work and completed_at is null for update;
      if not found then raise exception 'Reload follow-ups' using errcode='CR003'; end if;
      update public.crm_follow_ups set recipient_contact_id=recipient,
        assignee_staff_id=crm_private.require_active((item->>'assignee_staff_id')::uuid),
        action=item->>'action',due_at=(item->>'due_at')::timestamptz,note=item->>'note'
        where id=work;
      activity := 'follow_up_rescheduled';
    else
      raise exception 'Invalid follow-up operation' using errcode='22023';
    end if;
    update public.crm_events set revision=revision+1,updated_by=actor,updated_at=clock_timestamp()
      where id=target;
    select * into strict current_work from public.crm_follow_ups where id=work;
    insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
      values(target,actor,activity,jsonb_build_object('follow_up_id',work,
        'revision',inquiry.revision+1,'before',previous,'after',current_work));
  end if;
  insert into crm_private.follow_up_receipts(event_id,actor_id,request_id,fingerprint,revision)
    values(target,actor,submission,digest,inquiry.revision+1);
  return inquiry.revision+1;
end $$;
revoke all on function crm_private.change_follow_up(jsonb) from public, anon, authenticated, service_role;
