-- A live mapping requires a same-event function. Retiring it keeps its
-- identity and name even when the customer subsequently drops the function.
alter table crm_private.booking_coverage add column function_name text;
update crm_private.booking_coverage c set function_name=f.name
  from public.crm_functions f where f.id=c.function_id;
alter table crm_private.booking_coverage
  alter column function_name set not null,
  add column current_function_id uuid generated always as
    (case when retired_at is null then function_id end) stored,
  drop constraint booking_coverage_event_id_function_id_fkey,
  add foreign key(event_id,current_function_id)
    references public.crm_functions(event_id,id) on delete restrict;

-- Removing the last unresolved function leaves the inquiry open. The
-- separate conversion command still requires fresh, reviewed coverage.
-- Apply equally to legacy section edits, the function editor and Undo.
create or replace function crm_private.guard_booking_schedule() returns trigger
language plpgsql set search_path = '' as $$
declare
  target uuid;
  selected uuid;
begin
  if tg_table_name='crm_function_choices' then
    selected := case when tg_op='DELETE' then old.function_id else new.function_id end;
    if tg_op='UPDATE' and new.venues @> old.venues and new.venues <@ old.venues then return new; end if;
    if tg_op='INSERT' and cardinality(new.venues)=0 then return new; end if;
  else
    target := case when tg_op='DELETE' then old.event_id else new.event_id end;
    if tg_op='INSERT' then
      if exists(select from public.crm_events where id=target and stage='converted') then
        raise exception 'Reopen before adding functions' using errcode='23514';
      end if;
      return new;
    end if;
    selected := old.id;
    if tg_op='UPDATE' and (new.name,new.event_date,new.start_time,new.end_time)
      is not distinct from (old.name,old.event_date,old.start_time,old.end_time) then return new; end if;
  end if;
  if exists(select from crm_private.booking_coverage where function_id=selected and retired_at is null)
    then raise exception 'Function linked to Booking' using errcode='23514'; end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
revoke all on function crm_private.guard_booking_schedule() from public, anon, authenticated, service_role;
