-- Seed a non-primary recipient and historical states before optional reminders.
do $$
declare
  staff uuid := public.crm_current_staff_id();
  target uuid := (select id from examples where scenario='missing');
  person uuid;
  recipient uuid;
begin
  insert into public.crm_people(full_name,phone_e164,created_by)
    values ('Secondary fixture','+919850001235',staff) returning id into person;
  insert into public.crm_event_contacts(event_id,person_id,is_primary)
    values (target,person,false) returning id into recipient;
  insert into public.crm_follow_ups(event_id,recipient_contact_id,assignee_staff_id,action,
      due_at,note,created_by,completed_at,completed_by,closed_by_event)
    values
      (target,recipient,staff,'other',now(),E'\t\n ',staff,null,null,false),
      (target,recipient,staff,'send_quote',now(),'Include DJ',staff,null,null,false),
      (target,recipient,staff,'call',now(),'Call about budget',staff,now(),staff,false),
      (target,recipient,staff,'visit',now(),null,staff,now(),staff,true);
end $$;

-- Compare by name because the generated contact link changes column position.
create temp table old_reminders as select to_jsonb(f) as body from public.crm_follow_ups f;
