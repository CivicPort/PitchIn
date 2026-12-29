-- A bet someone opens on themselves waits for an admin first. Nobody can bet on it, so no minutes move, until one says yes.
alter table questions
  drop constraint questions_state_check,
  add constraint questions_state_check
    check (state in ('ASKED','OPEN','CLOSED','POSTED','REVIEW','APPROVAL','PAID','VOID')),
  add not_approved boolean not null default false, -- ended without ever opening
  add check (not not_approved or state='VOID');
