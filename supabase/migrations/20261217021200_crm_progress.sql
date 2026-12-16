-- Intake uses the enclosing save's fingerprint. Composer requests have their
-- own identity so two intentional posts can have exactly the same text.
create unique index crm_progress_request
  on public.crm_event_history(actor_staff_id, (details->>'request_id'))
  where kind='progress_note';

create function crm_private.append_progress(target uuid, submission uuid, body text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  entry public.crm_event_history;
begin
  if body is null or body !~ '[^[:space:]]' or char_length(body)>2000 then
    raise exception 'Invalid update' using errcode='22023';
  end if;
  -- Order against edits under the same lock. Nothing about the editable
  -- record changes, so other staff can still finish an in-flight edit.
  perform 1 from public.crm_events where id=target for update;
  if not found then raise exception 'Missing event' using errcode='CR003'; end if;
  insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
    values(target,actor,'progress_note',
      jsonb_strip_nulls(jsonb_build_object('body',body,'request_id',submission)))
    on conflict (actor_staff_id, (details->>'request_id')) where kind='progress_note'
    do nothing returning * into entry;
  if found then
    return jsonb_build_object('id',entry.id,'replayed',false);
  end if;
  select * into strict entry from public.crm_event_history
    where actor_staff_id=actor and kind='progress_note' and details->>'request_id'=submission::text;
  if entry.event_id <> target or entry.details->>'body' is distinct from body then
    raise exception 'Submission changed' using errcode='CR002';
  end if;
  return jsonb_build_object('id',entry.id,'replayed',true);
end $$;
revoke all on function crm_private.append_progress(uuid,uuid,text)
  from public, anon, authenticated, service_role;
