-- Optional automatic trader, one account per market so it can never lose more than its budget there.
create table starters (
  market_id bigint primary key references markets on delete cascade,
  user_id bigint not null references users,
  anchor smallint not null check (anchor between 5 and 95),
  size integer not null check (size > 0),
  created_at timestamptz not null default now()
);
