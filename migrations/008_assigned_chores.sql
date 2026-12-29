-- Admins can give a chore to someone. It waits as 'assigned' until that person completes it, then an admin confirms it as usual.
alter table chore_done drop constraint chore_done_status_check,
  add check (status in ('assigned','waiting','confirmed','declined')),
  add assigned_by bigint references users,
  add sent_back boolean not null default false,
  add check (status <> 'assigned' or assigned_by is not null);
create index chore_done_assigned on chore_done (user_id) where status = 'assigned';
