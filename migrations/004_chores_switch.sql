-- Chores replace cash instead of being added to it. Minutes use the same ledger as cash,
-- in separate accounts: $1.00 and 1 minute are both 100,000 units, and the two never mix.
alter table play_settings add chores boolean not null default false,
  add start_minutes smallint not null default 60 check (start_minutes between 10 and 600),
  drop play_for, drop chore_rate, drop chore_max;
alter table questions add chores boolean not null default false, drop chore_rate, drop chore_max;
alter table users add chores_started boolean not null default false;
alter table accounts add chores boolean not null default false, add check (not chores or user_id is not null);
drop index accounts_user;
create unique index accounts_user on accounts (user_id, kind, chores) where user_id is not null;
insert into accounts (kind, user_id, chores) select k, id, true from users, unnest(array['wallet','hold']) k;
