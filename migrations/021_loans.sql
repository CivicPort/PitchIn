-- Borrowing for a reward. A parent approves each loan, interest is added every week, and half of each chore pays it back.
alter table play_settings
  add borrowing boolean not null default false,
  add loan_down smallint not null default 20 check (loan_down between 5 and 90), -- percent of the price to put in first
  add loan_interest smallint not null default 10 check (loan_interest between 1 and 25), -- percent a week
  add loan_most smallint not null default 60 check (loan_most between 5 and 600), -- minutes
  add loan_weeks smallint not null default 4 check (loan_weeks between 1 and 12); -- to pay it all back
create table loans (
  id bigint generated always as identity primary key,
  user_id bigint not null references users,
  reward text not null, -- its name and price when they asked, and the terms they agreed to
  price integer not null,
  down integer not null check (down > 0),
  borrowed integer not null check (borrowed > 0),
  rate smallint not null,
  weeks smallint not null,
  status text not null default 'waiting' check (status in ('waiting','open','paid','forgiven','declined')),
  -- These three are in units, like the ledger.
  interest bigint not null default 0,
  paid bigint not null default 0,
  owed bigint not null default 0 check (owed >= 0),
  next_interest_at timestamptz,
  due_at timestamptz, -- after this an open loan is overdue
  reply text check (length(reply) <= 200),
  decided_by bigint references users,
  created_at timestamptz not null default now(),
  ended_at timestamptz, -- when it was paid, forgiven or turned down
  check (price = down + borrowed),
  check (interest between 0 and borrowed * 50000::bigint), -- never more than half of what was borrowed
  check (status not in ('open','paid') or owed = borrowed * 100000::bigint + interest - paid),
  check ((status = 'open') = (next_interest_at is not null)),
  check (status <> 'open' or owed > 0 and due_at is not null),
  check (status <> 'paid' or owed = 0),
  check ((status in ('waiting','open')) = (ended_at is null))
);
create unique index loans_one_at_a_time on loans (user_id) where status in ('waiting','open');
create index loans_user on loans (user_id, id);
alter table transfers drop constraint transfers_kind_check,
  add constraint transfers_kind_check check (kind in ('credit','order','cancel','close','payout','earned','reward','refund',
    'removed','jar','jar_back','bank_in','bank_out','bond_in','bond_out','fund_in','fund_out','fund_back','badge',
    'loan_down','loan_pay'));
