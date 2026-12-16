create trigger crm_snapshot_reopen_activity before insert on public.crm_event_history
  for each row when (new.kind = 'inquiry_reopened')
  execute function crm_private.snapshot_follow_up_activity();

create unique index crm_reopen_request
  on public.crm_event_history(event_id, actor_staff_id, (details->>'request_id'))
  where kind = 'inquiry_reopened';

-- Reopening is part of the permanent loss decision history, including its retry receipt.
create trigger crm_reopen_immutable before update or delete on public.crm_event_history
  for each row when (old.kind = 'inquiry_reopened')
  execute function crm_private.protect_loss_decision();
