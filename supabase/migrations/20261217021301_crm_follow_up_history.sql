-- Keep the activity truthful for edits that leave the due time unchanged.
create or replace function crm_private.change_follow_up(command jsonb) returns integer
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
  saved_revision integer;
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
    if operation='add' and work is null then
      work := crm_private.add_follow_up(target,recipient,item,actor);
      select * into strict current_work from public.crm_follow_ups where id=work;
      activity := 'follow_up_added';
    elsif operation='edit' then
      if item is null or (item->>'due_at') !~ '(Z|[+-][0-9]{2}:[0-9]{2})$' then
        raise exception 'Reminder requires a time zone' using errcode='22023';
      end if;
      select * into previous from public.crm_follow_ups
        where event_id=target and id=work and completed_at is null for update;
      if not found then raise exception 'Reload follow-ups' using errcode='CR003'; end if;
      update public.crm_follow_ups set recipient_contact_id=recipient,
        assignee_staff_id=crm_private.require_active((item->>'assignee_staff_id')::uuid),
        action=item->>'action',due_at=(item->>'due_at')::timestamptz,note=item->>'note'
        where id=work returning * into current_work;
      activity := case
        when previous.due_at <> current_work.due_at then 'follow_up_rescheduled'
        when previous.assignee_staff_id <> current_work.assignee_staff_id then 'follow_up_assigned'
        when previous is distinct from current_work then 'follow_up_edited'
      end;
    else
      raise exception 'Invalid follow-up operation' using errcode='22023';
    end if;
    if activity is not null then
      update public.crm_events set revision=revision+1,updated_by=actor,updated_at=clock_timestamp()
        where id=target returning revision into saved_revision;
      insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
        values(target,actor,activity,jsonb_build_object('follow_up_id',work,
          'assignee_staff_id',current_work.assignee_staff_id,'revision',saved_revision,
          'before',previous,'after',current_work));
    end if;
  end if;
  -- Completion owns its revision. Read the resulting value under the event
  -- lock, including unchanged edits that only need a retry receipt.
  if saved_revision is null then
    select revision into strict saved_revision from public.crm_events where id=target;
  end if;
  insert into crm_private.follow_up_receipts(event_id,actor_id,request_id,fingerprint,revision)
    values(target,actor,submission,digest,saved_revision);
  return saved_revision;
end $$;
revoke all on function crm_private.change_follow_up(jsonb) from public, anon, authenticated, service_role;
