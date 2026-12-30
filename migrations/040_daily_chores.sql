-- Chores the app hands out by itself every day, so no parent has to. For each chore: nobody (no), someone picked at
-- random (mix), everyone (all) or always the same person (one). daily_on is the last day it was handed out.
alter table play_settings add daily boolean not null default false,
  add daily_zone text not null default 'UTC',
  add daily_by bigint references users,
  add check (not daily or daily_by is not null);
alter table chores add daily text not null default 'mix' check (daily in ('no','mix','all','one')),
  add daily_for bigint references users,
  add daily_on date,
  add check ((daily = 'one') = (daily_for is not null));
-- Who is in when it is random or for everyone. Until a parent chooses, that is everyone who is not a parent.
alter table users add daily boolean;
