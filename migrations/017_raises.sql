-- Someone can ask for a chore to pay more, and has to say why. An admin decides.
create table raises (
  id bigint generated always as identity primary key,
  user_id bigint not null references users,
  chore_id bigint not null references chores,
  old_minutes integer not null, -- what the chore paid when they asked
  minutes integer not null check (minutes between 1 and 240 and minutes > old_minutes),
  reason text not null check (length(reason) between 10 and 300),
  status text not null default 'waiting' check (status in ('waiting','approved','declined')),
  reply text check (length(reply) <= 200),
  decided_by bigint references users,
  created_at timestamptz not null default now(),
  check ((status = 'waiting') = (decided_by is null))
);
create unique index raises_one_waiting on raises (user_id, chore_id) where status = 'waiting';
create index raises_user on raises (user_id, id);
