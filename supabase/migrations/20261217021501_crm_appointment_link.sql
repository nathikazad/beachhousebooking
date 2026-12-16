-- A completed appointment must link to an actual visit on the same inquiry.
alter table public.crm_visits add unique(event_id,id);
alter table public.crm_visit_appointments add constraint crm_appointment_actual
  foreign key (event_id,completed_visit_id) references public.crm_visits(event_id,id);
