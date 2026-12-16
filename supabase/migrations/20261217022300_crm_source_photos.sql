-- No public object keys or PostgREST surface. A form is the lock shared by
-- both sides, discard and save. Only the server can allocate a form.
create table crm_private.intake_forms (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.crm_staff,
  expires_at timestamptz default now() + interval '24 hours',
  event_id uuid references public.crm_events,
  attached_at timestamptz,
  check ((event_id is null) = (attached_at is null)),
  check ((event_id is null) = (expires_at is not null))
);
create index intake_expiry on crm_private.intake_forms(expires_at) where event_id is null;
create index intake_event on crm_private.intake_forms(event_id, attached_at) where event_id is not null;

create table crm_private.source_photos (
  draft_id uuid not null references crm_private.intake_forms on delete cascade,
  side text not null check (side in ('front','back')),
  version integer not null check (version > 0),
  uploaded_at timestamptz not null default clock_timestamp(),
  mime text not null check (mime in ('image/jpeg','image/png','image/webp')),
  bytes bytea not null check (octet_length(bytes) between 1 and 4194304),
  thumbnail bytea not null,
  primary key (draft_id,side)
);
alter table crm_private.intake_forms enable row level security;
alter table crm_private.source_photos enable row level security;
revoke all on crm_private.intake_forms, crm_private.source_photos from public, anon, authenticated, service_role;
