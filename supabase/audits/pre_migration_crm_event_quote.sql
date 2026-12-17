-- BH-101 preflight. Read-only, no names, original terms, row IDs or document data.
select
  count(*) as events,
  count(current_quote_version_id) as selected,
  count(*) filter (where current_quote_version_id is null and estimate_paise is not null
    and not exists (select from public.crm_quote_options where event_id=e.id)) as plain_estimates,
  count(*) filter (where current_quote_version_id is null and
    exists (select from public.crm_quote_options where event_id=e.id)) as needs_review,
  (select count(*) from public.crm_quote_options) as offers,
  (select count(*) from public.crm_quote_versions) as versions,
  (select count(*) from public.crm_event_history where kind='quote_sent') as sent,
  (select count(*) from public.crm_stays) as stay_rows,
  (select count(stays) from crm_private.function_undo) as undo_stays,
  (select count(*) from public.crm_function_choices) as answers
from public.crm_events e;

-- Include textual dependencies, which PostgreSQL cannot track in pg_depend.
select oid::regprocedure as routine from pg_proc
  where pronamespace in ('public'::regnamespace,'crm_private'::regnamespace)
    and prosrc ~* '(crm_stays|function_stays|stay_fields|insert_function_details|\.stays|crm_quote_options|option_id|crm_quote_versions|estimate_paise|current_quote_version_id)'
  order by 1;
select distinct pg_describe_object(d.classid,d.objid,d.objsubid) as dependency
  from pg_depend d
  where d.refclassid='pg_class'::regclass and d.refobjid in
    ('public.crm_stays'::regclass,'public.crm_quote_options'::regclass,'public.crm_quote_versions'::regclass,
     'crm_private.function_undo'::regclass)
  order by 1;
select tablename,policyname,cmd,roles from pg_policies where schemaname='public'
  and tablename in ('crm_stays','crm_quote_options','crm_quote_versions');
select table_name,grantee,privilege_type from information_schema.role_table_grants
  where table_schema='public' and table_name in ('crm_stays','crm_quote_options','crm_quote_versions')
  order by 1,2,3;
