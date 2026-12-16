-- A package has a stable identity. Every revision owns its complete set of
-- prices, including optional extras that do not change the offered amount.
create table public.crm_quote_options (
  id uuid primary key,
  event_id uuid not null references public.crm_events,
  position integer not null check (position > 0),
  unique (event_id, id),
  unique (event_id, position)
);

create function crm_private.valid_quote_extras(items jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare item jsonb;
begin
  if jsonb_typeof(items) <> 'array' then return false; end if;
  for item in select value from jsonb_array_elements(items) loop
    if jsonb_typeof(item) <> 'object'
      or not item ?& array['name','price_paise']
      or item - 'name' - 'price_paise' <> '{}'
      or jsonb_typeof(item->'name') <> 'string' or btrim(item->>'name') = ''
      or (item->'price_paise' <> 'null' and (
        jsonb_typeof(item->'price_paise') <> 'number'
        or item->>'price_paise' !~ '^[0-9]+$'
        or (item->>'price_paise')::numeric > 9007199254740991
      )) then return false;
    end if;
  end loop;
  return true;
end $$;
revoke all on function crm_private.valid_quote_extras(jsonb) from public, anon, authenticated, service_role;

create table public.crm_quote_versions (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null,
  option_id uuid not null,
  version integer not null check (version > 0),
  name text not null check (btrim(name) <> ''),
  amount_paise bigint not null check (amount_paise between 0 and 9007199254740991),
  gst text check (gst in ('extra','extra_18','included','none')),
  inclusions text,
  extras jsonb not null check (crm_private.valid_quote_extras(extras)),
  deposit_paise bigint check (deposit_paise between 0 and 9007199254740991),
  deposit_terms text,
  revision_note text,
  actor_staff_id uuid not null references public.crm_staff,
  created_at timestamptz not null default clock_timestamp(),
  foreign key (event_id, option_id) references public.crm_quote_options(event_id, id),
  unique (option_id, version),
  unique (event_id, id, amount_paise)
);

create function crm_private.protect_quote_version() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Append a quote revision instead' using errcode='23514';
end $$;
revoke all on function crm_private.protect_quote_version() from public, anon, authenticated, service_role;
create trigger keep_quote_terms before update or delete on public.crm_quote_versions
  for each row execute function crm_private.protect_quote_version();

alter table public.crm_quote_options enable row level security;
alter table public.crm_quote_versions enable row level security;
revoke all on public.crm_quote_options, public.crm_quote_versions from public, anon, authenticated, service_role;
grant select on public.crm_quote_options, public.crm_quote_versions to authenticated;
create policy crm_staff_read on public.crm_quote_options for select to authenticated
  using ((select public.crm_current_staff_id()) is not null);
create policy crm_staff_read on public.crm_quote_versions for select to authenticated
  using ((select public.crm_current_staff_id()) is not null);
