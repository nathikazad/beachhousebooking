-- Completion stores IDs and an edit stores contact links. Neither can recover
-- the recipient's name after a contact correction. Capture the small display
-- snapshot while the writer still holds the event lock. Keep its fields intact.
create function crm_private.snapshot_follow_up_activity() returns trigger
language plpgsql set search_path = '' as $$
declare
  snapshots jsonb;
begin
  select jsonb_object_agg(ref.key, jsonb_build_object(
    'action', f.action, 'due_at', f.due_at, 'assignee_staff_id', f.assignee_staff_id,
    'recipient_name', p.full_name
  )) into snapshots
  from (values ('work', (new.details->>'follow_up_id')::uuid),
               ('next', (new.details->>'next_id')::uuid)) ref(key, id)
  join public.crm_follow_ups f on f.id=ref.id and f.event_id=new.event_id
  join public.crm_event_contacts c on c.id=f.recipient_contact_id and c.event_id=f.event_id
  join public.crm_people p on p.id=c.person_id;
  new.details := new.details || coalesce(snapshots, '{}'::jsonb);
  return new;
end $$;

revoke all on function crm_private.snapshot_follow_up_activity()
  from public, anon, authenticated, service_role;

create trigger crm_snapshot_follow_up_activity before insert on public.crm_event_history
  for each row when (new.kind in ('follow_up_added', 'follow_up_edited', 'follow_up_assigned',
    'follow_up_rescheduled', 'follow_up_completed'))
  execute function crm_private.snapshot_follow_up_activity();
