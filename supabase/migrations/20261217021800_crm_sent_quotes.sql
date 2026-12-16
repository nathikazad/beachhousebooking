-- One attempt belongs to one rep on one event. A second deliberate send
-- receives a fresh request ID even if the headline amount is unchanged.
create unique index crm_quote_sent_request
  on public.crm_event_history(event_id, actor_staff_id, (details->>'request_id'))
  where kind = 'quote_sent';

-- Browser roles already have read-only access. Preserve the original offer
-- even if a later server-side operation edits or removes other activity.
create function crm_private.protect_sent_quote() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Sent quotes are immutable' using errcode = '23514';
end $$;
revoke all on function crm_private.protect_sent_quote() from public, anon, authenticated, service_role;
create trigger crm_sent_quote_immutable before update or delete on public.crm_event_history
  for each row when (old.kind = 'quote_sent') execute function crm_private.protect_sent_quote();
