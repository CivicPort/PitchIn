-- Playing for chores: a net loss in a chores market becomes minutes of chores.
create table play_settings (
  one boolean primary key default true check (one),
  play_for text not null default 'cash' check (play_for in ('cash','chores')),
  chore_rate smallint not null default 1 check (chore_rate between 1 and 60),     -- minutes for each dollar lost
  chore_max smallint not null default 120 check (chore_max between 5 and 600)     -- most minutes from one market
);
insert into play_settings default values;

-- Copied when a market opens, so changing the switch never changes a bet already made. Null means cash.
alter table questions add chore_rate smallint, add chore_max smallint,
  add check ((chore_rate is null) = (chore_max is null));

create table chores (
  id bigint generated always as identity primary key,
  name text not null check (length(name) between 2 and 60),
  minutes smallint not null check (minutes between 1 and 240),
  active boolean not null default true
);
insert into chores (name, minutes) values ('Take out the trash', 5), ('Wash the dishes', 15), ('Vacuum a room', 15), ('Fold the laundry', 20), ('Clean the bathroom', 30);

create table chore_debts (
  question_id bigint not null references questions,
  user_id bigint not null references users,
  lost bigint not null check (lost > 0),
  minutes smallint not null check (minutes > 0),
  created_at timestamptz not null default now(),
  primary key (question_id, user_id)
);
create index chore_debts_user on chore_debts (user_id);

create table chore_done (
  id bigint generated always as identity primary key,
  user_id bigint not null references users,
  name text not null,
  minutes smallint not null check (minutes > 0),
  counted smallint not null default 0 check (counted between 0 and minutes), -- how much of it paid off time owed
  status text not null default 'waiting' check (status in ('waiting','confirmed','declined')),
  decided_by bigint references users,
  created_at timestamptz not null default now()
);
create index chore_done_user on chore_done (user_id);
create index transfers_market on transfers (market_id);
