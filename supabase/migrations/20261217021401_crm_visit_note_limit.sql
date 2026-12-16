-- Both walk-ins and completed appointments copy the note to event history.
alter table public.crm_visits add constraint crm_visit_note_length
  check (char_length(note) <= 2000);
