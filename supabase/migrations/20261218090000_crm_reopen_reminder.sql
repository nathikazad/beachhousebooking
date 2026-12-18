-- Let staff uncheck a reminder they completed by mistake. Reopening clears
-- the completion and returns the reminder to its assignee's open work.
-- Reminders closed because the event was lost or converted stay closed.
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

  -- Old commands can retrieve an exact receipt above, never create new
  -- recipient-based work. Check the clock only after recovering a retry.
  if operation in ('add','edit') then
    if item is null or jsonb_typeof(item->'task') is distinct from 'string'
       or char_length(item->>'task') > 2000
       or item - 'task' - 'due_at' <> '{}'::jsonb
       or coalesce(item->>'due_at','') !~ '(Z|[+-][0-9]{2}:[0-9]{2})$'
       or (item->>'due_at')::timestamptz <= clock_timestamp()
    then raise exception 'Invalid reminder' using errcode='22023'; end if;
  elsif item is not null then
    raise exception 'Unexpected item' using errcode='22023';
  end if;

  if operation='add' and work is null then
    insert into public.crm_follow_ups(event_id,assignee_staff_id,task,due_at,created_by)
      values(target,actor,item->>'task',(item->>'due_at')::timestamptz,actor)
      returning * into current_work;
    activity := 'follow_up_added';
  else
    select * into previous from public.crm_follow_ups where id=work and event_id=target for update;
    if not found or (previous.completed_at is not null) <> (operation='reopen')
       or (previous.deleted_at is not null) <> (operation='restore')
    then raise exception 'Reload reminder' using errcode='CR003'; end if;

    case operation
      when 'edit' then
        update public.crm_follow_ups set task=item->>'task',due_at=(item->>'due_at')::timestamptz
          where id=work returning * into current_work;
        activity := case when previous.due_at<>current_work.due_at then 'follow_up_rescheduled'
          else 'follow_up_edited' end;
      when 'complete' then
        update public.crm_follow_ups set completed_by=actor,completed_at=clock_timestamp()
          where id=work returning * into current_work;
        activity := 'follow_up_completed';
      when 'reopen' then
        -- Stage changes close the remaining work; only a mistaken check reopens.
        -- Older structured work must still name a contact on this event.
        if previous.closed_by_event or (previous.recipient_contact_id is not null and not exists (
             select 1 from public.crm_event_contacts c where c.id=previous.recipient_contact_id and c.event_id=target))
        then raise exception 'Reload reminder' using errcode='CR003'; end if;
        perform crm_private.require_active(previous.assignee_staff_id);
        update public.crm_follow_ups set completed_by=null,completed_at=null
          where id=work returning * into current_work;
        activity := 'follow_up_reopened';
      when 'delete' then
        update public.crm_follow_ups set deleted_by=actor,deleted_at=clock_timestamp()
          where id=work returning * into current_work;
        activity := 'follow_up_deleted';
      when 'restore' then
        if previous.deleted_by is distinct from actor or previous.deleted_at < clock_timestamp()-interval '1 minute'
           or not exists (
             select 1 from public.crm_event_history h where h.event_id=target and h.kind='follow_up_deleted'
               and h.details->>'follow_up_id'=work::text and h.details->>'revision'=inquiry.revision::text
           )
        then raise exception 'Undo expired' using errcode='CR003'; end if;
        perform crm_private.require_active(previous.assignee_staff_id);
        update public.crm_follow_ups set deleted_by=null,deleted_at=null
          where id=work returning * into current_work;
        activity := 'follow_up_restored';
      else raise exception 'Invalid operation' using errcode='22023';
    end case;
  end if;
  saved_revision := inquiry.revision;
  if previous is distinct from current_work then
    update public.crm_events set revision=revision+1,updated_by=actor,updated_at=clock_timestamp()
      where id=target returning revision into saved_revision;
    insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
      values(target,actor,activity,jsonb_build_object('follow_up_id',current_work.id,
        'assignee_staff_id',current_work.assignee_staff_id,'revision',saved_revision,
        'before',previous,'after',current_work));
  end if;
  insert into crm_private.follow_up_receipts(event_id,actor_id,request_id,fingerprint,revision)
    values(target,actor,submission,digest,saved_revision);
  return saved_revision;
end $$;
