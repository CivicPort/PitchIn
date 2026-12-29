-- Money is a whole number of $0.00001. Prices are whole cents. Shares are whole numbers.

create table users (
  id bigint generated always as identity primary key,
  name text not null check (length(name) between 2 and 30),
  pass text not null,
  role text not null default 'member' check (role in ('member','admin')),
  is_bot boolean not null default false,
  daily_limit bigint check (daily_limit >= 0),
  next_daily_limit bigint check (next_daily_limit >= 0),
  next_limit_at timestamptz,
  paused_until timestamptz,
  created_at timestamptz not null default now()
);
create unique index users_name on users (lower(name));

create table sessions (
  token_hash bytea primary key,
  user_id bigint not null references users,
  expires_at timestamptz not null
);

create table invites (
  code_hash bytea primary key,
  created_by bigint not null references users,
  credit bigint not null check (credit >= 0),
  expires_at timestamptz not null,
  used_by bigint references users
);

create table questions (
  id bigint generated always as identity primary key,
  title text not null check (length(title) between 5 and 160),
  category text not null,
  fee_rate smallint not null check (fee_rate between 0 and 10),
  closes_at timestamptz not null,
  creator_id bigint not null references users,
  resolver_id bigint not null references users,
  reviewer_id bigint not null references users,
  state text not null default 'OPEN'
    check (state in ('OPEN','CLOSED','POSTED','REVIEW','APPROVAL','PAID','VOID')),
  result smallint,
  closed_at timestamptz,
  challenge_until timestamptz,
  paid_total bigint,
  created_at timestamptz not null default now(),
  check (resolver_id <> reviewer_id)
);
create index questions_state on questions (state, closes_at);

create table markets (
  id bigint generated always as identity primary key,
  question_id bigint not null references questions on delete cascade,
  idx smallint not null,
  name text not null,
  last_y smallint,
  volume bigint not null default 0,
  house_fees bigint not null default 0,
  rebates bigint not null default 0,
  unique (question_id, idx)
);

-- Cash. House and issuance balances are added up from entries, never cached,
-- so trades in different markets do not queue behind one shared row.
create table accounts (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('wallet','hold','escrow','house','issuance')),
  user_id bigint references users,
  market_id bigint references markets on delete cascade,
  balance bigint not null default 0 check (balance >= 0),
  check ((kind in ('wallet','hold')) = (user_id is not null)),
  check ((kind = 'escrow') = (market_id is not null))
);
create unique index accounts_user on accounts (user_id, kind) where user_id is not null;
create unique index accounts_market on accounts (market_id) where market_id is not null;
create unique index accounts_single on accounts (kind) where kind in ('house','issuance');
insert into accounts (kind) values ('house'), ('issuance');

create table orders (
  id bigint generated always as identity primary key,
  market_id bigint not null references markets on delete cascade,
  user_id bigint not null references users,
  act text not null check (act in ('buy','sell')),
  side text not null check (side in ('Y','N')),
  px smallint not null check (px between 1 and 99),
  qty integer not null check (qty > 0),
  filled integer not null default 0 check (filled between 0 and qty),
  status text not null check (status in ('open','filled','cancelled')),
  -- Every order sits on one Yes-price axis: buying No at 38 is offering Yes at 62.
  bid boolean not null generated always as ((side = 'Y') = (act = 'buy')) stored,
  y smallint not null generated always as (case when side = 'Y' then px else 100 - px end) stored,
  created_at timestamptz not null default now()
);
create index orders_book on orders (market_id, bid, y, id) where status = 'open';
create index orders_user on orders (user_id) where status = 'open';

create table trades (
  id bigint generated always as identity primary key,
  market_id bigint not null references markets on delete cascade,
  maker_order bigint not null references orders on delete cascade,
  taker_order bigint not null references orders on delete cascade,
  maker_id bigint not null references users,
  taker_id bigint not null references users,
  y smallint not null,
  qty integer not null check (qty > 0),
  maker_bought bigint not null,
  taker_bought bigint not null,
  fee bigint not null check (fee >= 0),
  rebate bigint not null check (rebate between 0 and fee),
  created_at timestamptz not null default now(),
  check (maker_id <> taker_id)
);
create index trades_market on trades (market_id, id);
create index trades_taker on trades (taker_id, created_at);
create index trades_maker on trades (maker_id, created_at);

create table positions (
  market_id bigint not null references markets on delete cascade,
  user_id bigint not null references users,
  yes integer not null default 0 check (yes >= 0),
  no integer not null default 0 check (no >= 0),
  yes_held integer not null default 0 check (yes_held >= 0),
  no_held integer not null default 0 check (no_held >= 0),
  yes_cost bigint not null default 0 check (yes_cost >= 0),
  no_cost bigint not null default 0 check (no_cost >= 0),
  primary key (market_id, user_id)
);
create index positions_user on positions (user_id);

create table settlements (
  question_id bigint not null references questions,
  user_id bigint not null references users,
  paid_in bigint not null,
  received bigint not null,
  primary key (question_id, user_id)
);

create table transfers (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('credit','order','cancel','close','payout')),
  market_id bigint references markets,
  created_at timestamptz not null default now()
);
create unique index transfers_one_payout on transfers (market_id) where kind = 'payout';

create table entries (
  id bigint generated always as identity primary key,
  transfer_id bigint not null references transfers,
  account_id bigint not null references accounts,
  amount bigint not null check (amount <> 0)
);
create index entries_account on entries (account_id, id);
create index entries_transfer on entries (transfer_id);

-- Balances change only through entries, and every batch of entries must add up to zero.
create function apply_entries() returns trigger language plpgsql as $$
begin
  if exists (select 1 from n group by transfer_id having sum(amount) <> 0) then
    raise exception 'transfer does not add up to zero';
  end if;
  update accounts a set balance = a.balance + d.total
    from (select account_id, sum(amount)::bigint total from n group by account_id) d
    where a.id = d.account_id and a.kind not in ('house','issuance');
  return null;
end $$;
create trigger entries_apply after insert on entries
  referencing new table as n for each statement execute function apply_entries();

create function refuse_change() returns trigger language plpgsql as $$
begin raise exception '% rows cannot be changed or deleted', tg_table_name; end $$;
create trigger entries_fixed before update or delete or truncate on entries
  for each statement execute function refuse_change();
create trigger transfers_fixed before update or delete or truncate on transfers
  for each statement execute function refuse_change();

create table credits (
  id bigint generated always as identity primary key,
  user_id bigint not null references users,
  amount bigint not null check (amount > 0),
  requested_by bigint not null references users,
  approved_by bigint references users,
  created_at timestamptz not null default now()
);

create table requests (
  user_id bigint not null references users,
  key uuid not null,
  hash text not null,
  response jsonb,
  created_at timestamptz not null default now(),
  primary key (user_id, key)
);

create table events (
  id bigint generated always as identity primary key,
  question_id bigint references questions on delete cascade,
  user_id bigint references users,
  text text not null,
  created_at timestamptz not null default now()
);
create index events_question on events (question_id, id);

create table audits (
  id bigint generated always as identity primary key,
  problems jsonb not null,
  created_at timestamptz not null default now()
);
