-- The original decision is also the receipt, even after a later reopening.
create unique index crm_loss_request
  on public.crm_event_history(event_id, actor_staff_id, (details->>'request_id'))
  where kind in ('quote_declined','inquiry_declined','no_response');

create function crm_private.protect_loss_decision() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Loss decisions are immutable' using errcode = '23514';
end $$;
revoke all on function crm_private.protect_loss_decision() from public, anon, authenticated, service_role;
create trigger crm_loss_immutable before update or delete on public.crm_event_history
  for each row when (old.kind in ('quote_declined','inquiry_declined','no_response'))
  execute function crm_private.protect_loss_decision();
