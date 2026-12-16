alter table public.crm_visit_appointments add check (char_length(note) <= 2000);
