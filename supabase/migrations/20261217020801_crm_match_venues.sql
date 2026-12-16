-- BH-5 includes this projection in the reviewed inquiry snapshot.
create or replace function crm_private.function_venue_names(function_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce((select to_jsonb(c.venues) from public.crm_function_choices c
    where c.function_id=$1), '[]'::jsonb)
$$;
revoke all on function crm_private.function_venue_names(uuid)
  from public, anon, authenticated, service_role;
