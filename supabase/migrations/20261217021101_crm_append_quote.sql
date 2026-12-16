-- The parent command already holds the event lock. Recheck it here so that
-- competing saves cannot allocate the same position or version. Never use a
-- submitted actor, version, position, or computed total.
create function crm_private.append_quote(target uuid, item jsonb, adding_only boolean)
returns public.crm_quote_versions language plpgsql set search_path = '' as $$
declare
  actor uuid := crm_private.require_active(public.crm_current_staff_id());
  package uuid := (item->>'option_id')::uuid;
  previous public.crm_quote_versions;
  result public.crm_quote_versions;
begin
  perform 1 from public.crm_events where id=target for no key update;
  if not found then raise exception 'Reload event' using errcode='CR003'; end if;

  select * into previous from public.crm_quote_versions
    where event_id=target and option_id=package order by version desc limit 1;
  if not found then
    insert into public.crm_quote_options(id,event_id,position)
      select package,target,coalesce(max(position),0)+1 from public.crm_quote_options where event_id=target;
  elsif adding_only then
    raise exception 'Option already exists' using errcode='22023';
  elsif (to_jsonb(previous) - array['id','event_id','version','actor_staff_id','created_at']) = item then
    return previous;
  end if;

  insert into public.crm_quote_versions(event_id,option_id,version,name,amount_paise,gst,
    inclusions,extras,deposit_paise,deposit_terms,revision_note,actor_staff_id)
  values(target,package,coalesce(previous.version,0)+1,item->>'name',(item->>'amount_paise')::bigint,
    item->>'gst',item->>'inclusions',item->'extras',(item->>'deposit_paise')::bigint,
    item->>'deposit_terms',item->>'revision_note',actor)
  returning * into result;
  return result;
end $$;
revoke all on function crm_private.append_quote(uuid,jsonb,boolean) from public, anon, authenticated, service_role;
