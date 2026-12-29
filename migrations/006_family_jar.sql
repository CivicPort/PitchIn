-- A shared goal that people put earned minutes into. One at a time.
alter table transfers drop constraint transfers_kind_check,
  add check (kind in ('credit','order','cancel','close','payout','earned','reward','refund','removed','jar','jar_back'));

create table jars (
  id bigint generated always as identity primary key,
  name text not null check (length(name) between 2 and 60),
  goal integer not null check (goal between 10 and 10000),
  status text not null default 'open' check (status in ('open','full','enjoyed','cancelled')),
  created_by bigint not null references users,
  created_at timestamptz not null default now()
);
create unique index jars_one_active on jars ((true)) where status in ('open','full');

create table jar_gifts (
  id bigint generated always as identity primary key,
  jar_id bigint not null references jars,
  user_id bigint not null references users,
  minutes integer not null check (minutes > 0),
  created_at timestamptz not null default now()
);
create index jar_gifts_jar on jar_gifts (jar_id);
