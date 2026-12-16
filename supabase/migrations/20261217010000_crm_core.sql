-- Public reads through PostgREST. No write operations in exposed schemas.
create schema crm_private;
revoke all on schema crm_private from public, anon, authenticated, service_role;

create table public.crm_staff (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null unique references auth.users(id),
  display_name text not null check (btrim(display_name) <> ''),
  active boolean not null default false
);

create table public.crm_people (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (btrim(full_name) <> ''),
  phone_e164 text not null check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'
    and (phone_e164 not like '+91%' or phone_e164 ~ '^\+91[6-9][0-9]{9}$')),
  created_by uuid not null references public.crm_staff,
  created_at timestamptz not null default now()
);
create index crm_phone_matches on public.crm_people(phone_e164);

create table public.crm_events (
  id uuid primary key default gen_random_uuid(),
  owner_staff_id uuid not null references public.crm_staff,
  received_on date not null check (isfinite(received_on)),
  channel text not null check (channel in ('call','whatsapp','walk_in','other')),
  referral_source text,
  form_number text,
  bride_name text,
  budget_paise bigint check (budget_paise between 0 and 9007199254740991),
  notes text,
  stage text not null default 'new_inquiry'
    check (stage in ('new_inquiry','quote_sent','lost','converted')),
  revision integer not null default 1,
  created_by uuid not null references public.crm_staff,
  created_at timestamptz not null default now(),
  updated_by uuid not null references public.crm_staff,
  updated_at timestamptz not null default now(),
  request_id uuid not null,
  request_hash bytea not null,
  unique(created_by, request_id)
);

create table public.crm_event_contacts (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.crm_events,
  person_id uuid not null references public.crm_people,
  is_primary boolean not null,
  relationship text,
  responsibilities text,
  unique(event_id, person_id),
  unique(event_id, id)
);
create unique index crm_one_primary on public.crm_event_contacts(event_id) where is_primary;
create index crm_person_events on public.crm_event_contacts(person_id);

create table public.crm_functions (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.crm_events,
  position integer not null check (position > 0),
  name text not null check (btrim(name) <> ''),
  event_date date check (isfinite(event_date)),
  start_time time,
  end_time time,
  guest_count integer check (guest_count >= 0),
  notes text,
  unique(event_id, position)
);

create table public.crm_follow_ups (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.crm_events,
  recipient_contact_id uuid not null,
  foreign key(event_id, recipient_contact_id) references public.crm_event_contacts(event_id,id),
  assignee_staff_id uuid not null references public.crm_staff,
  action text not null check (action in ('call','send_quote','visit','other')),
  due_at timestamptz not null check (isfinite(due_at)),
  note text,
  created_by uuid not null references public.crm_staff,
  created_at timestamptz not null default now(),
  completed_by uuid references public.crm_staff,
  completed_at timestamptz,
  check ((completed_by is null) = (completed_at is null))
);
create index crm_today on public.crm_follow_ups(assignee_staff_id,due_at) where completed_at is null;
create index crm_event_work on public.crm_follow_ups(event_id);

create table public.crm_event_history (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.crm_events,
  actor_staff_id uuid not null references public.crm_staff,
  occurred_at timestamptz not null default now(),
  kind text not null,
  details jsonb not null default '{}'
);
create index crm_progress on public.crm_event_history(event_id,occurred_at);

-- Definer avoids a recursive staff policy. Returns only the caller's own membership.
create function public.crm_current_staff_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.crm_staff where auth_user_id = auth.uid() and active
$$;
revoke all on function public.crm_current_staff_id() from public, anon, authenticated, service_role;
grant execute on function public.crm_current_staff_id() to authenticated;

do $$
declare t text;
begin
  foreach t in array array['crm_staff','crm_people','crm_events','crm_event_contacts',
                           'crm_functions','crm_follow_ups','crm_event_history'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy crm_staff_read on public.%I for select to authenticated
                    using ((select public.crm_current_staff_id()) is not null)', t);
  end loop;
end $$;

-- Lock the staff row during assignment. A concurrent deactivation must recheck work.
create function crm_private.require_active(staff uuid) returns uuid
language plpgsql set search_path = '' as $$
begin
  perform 1 from public.crm_staff where id=staff and active for share;
  if not found then raise exception 'Inactive or missing staff' using errcode='42501'; end if;
  return staff;
end $$;

create function crm_private.guard_deactivation() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select from public.crm_events where owner_staff_id=old.id and stage in ('new_inquiry','quote_sent'))
    or exists (select from public.crm_follow_ups where assignee_staff_id=old.id and completed_at is null)
  then raise exception 'Reassign outstanding work first' using errcode='23514'; end if;
  return new;
end $$;
create trigger crm_staff_work before update of active on public.crm_staff
  for each row when (old.active and not new.active) execute function crm_private.guard_deactivation();

-- A multi-row save may be temporarily incomplete. Check its final state at commit.
create function crm_private.check_event() returns trigger
language plpgsql set search_path = '' as $$
declare
  target uuid;
  inquiry public.crm_events;
begin
  if tg_table_name='crm_events' then target := new.id;
  else
    if tg_op='UPDATE' and new.event_id <> old.event_id then
      raise exception 'Cannot move an event child' using errcode='23514';
    end if;
    target := old.event_id;
  end if;
  select * into inquiry from public.crm_events where id=target for no key update;
  if not found then return null; end if;
  if not exists (select from public.crm_event_contacts where event_id=target and is_primary)
    or not exists (select from public.crm_functions where event_id=target)
  then raise exception 'Primary contact and function required' using errcode='23514'; end if;
  if inquiry.stage in ('new_inquiry','quote_sent') then
    perform crm_private.require_active(inquiry.owner_staff_id);
    if not exists (select from public.crm_follow_ups where event_id=target and completed_at is null)
    then raise exception 'Schedule another follow-up or close the inquiry' using errcode='CR001'; end if;
  end if;
  return null;
end $$;
create constraint trigger crm_event_valid after insert or update on public.crm_events
  deferrable initially deferred for each row execute function crm_private.check_event();
create constraint trigger crm_primary_valid after update or delete on public.crm_event_contacts
  deferrable initially deferred for each row execute function crm_private.check_event();
create constraint trigger crm_function_valid after update or delete on public.crm_functions
  deferrable initially deferred for each row execute function crm_private.check_event();
create constraint trigger crm_work_valid after update or delete on public.crm_follow_ups
  deferrable initially deferred for each row execute function crm_private.check_event();
revoke all on all functions in schema crm_private from public, anon, authenticated, service_role;
