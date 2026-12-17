-- Append only so previously saved choices and their retry fingerprints stay valid.
-- This catalog describes CRM requests, independent of Booking inventory.
create or replace function crm_private.ordered_venues(selected text[]) returns text[]
language sql immutable strict set search_path = '' as $$
  select array(
    select venue from unnest(array['Blue House','Glass House','Annex','Meadow Lane','Le Chalet','Villa Armati','Daffodil'])
      with ordinality as catalog(venue, position)
    where venue = any(selected) order by position
  )
$$;
