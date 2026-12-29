-- Two more choices in the Bank: bonds, which lock minutes for a fixed rate, and a pretend market fund, which can go down.
alter table play_settings
  add bonds boolean not null default false,
  add bond_rate_1 smallint, -- percent a month for 1, 3 and 6 months
  add bond_rate_3 smallint,
  add bond_rate_6 smallint,
  add fund boolean not null default false,
  add fund_price bigint not null default 1000000 check (fund_price > 0), -- ledger units for one whole share
  add fund_next_at timestamptz not null default now(); -- when the next price is due
update play_settings set bond_rate_1 = bank_rate + 1, bond_rate_3 = bank_rate + 2, bond_rate_6 = bank_rate + 3;
alter table play_settings
  alter bond_rate_1 set not null, alter bond_rate_1 set default 6,
  alter bond_rate_3 set not null, alter bond_rate_3 set default 7,
  alter bond_rate_6 set not null, alter bond_rate_6 set default 8,
  add constraint longer_bonds_pay_more
    check (bank_rate < bond_rate_1 and bond_rate_1 < bond_rate_3 and bond_rate_3 < bond_rate_6 and bond_rate_6 <= 25),
  add constraint bonds_and_fund_need_bank check (bank or not (bonds or fund));

alter table transfers drop constraint transfers_kind_check,
  add constraint transfers_kind_check check (kind in ('credit','order','cancel','close','payout','earned','reward','refund',
    'removed','jar','jar_back','bank_in','bank_out','bond_in','bond_out','fund_in','fund_out','fund_back'));

create table bonds (
  id bigint generated always as identity primary key,
  user_id bigint not null references users,
  months smallint not null check (months in (1, 3, 6)),
  rate smallint not null check (rate > 0),
  amount bigint not null check (amount > 0), -- put in
  pays bigint not null check (pays >= amount), -- paid at the end, worked out when it was bought
  bought_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > bought_at),
  status text not null default 'open' check (status in ('open','paid','early','returned')),
  paid bigint check (paid >= amount), -- what was really paid back
  check ((status = 'open') = (paid is null))
);
create index bonds_open on bonds (ends_at) where status = 'open';
create index bonds_user on bonds (user_id, id);

-- One row for each day's price. A price is drawn when it is due and never before.
create table fund_prices (
  at timestamptz primary key,
  price bigint not null check (price > 0),
  change smallint not null -- in hundredths of a percent
);

-- Shares are counted in millionths. A waiting order goes through at the first price due after it was made.
create table fund_orders (
  id bigint generated always as identity primary key,
  user_id bigint not null references users,
  kind text not null check (kind in ('buy','sell')),
  amount bigint check (amount > 0), -- minutes asked for. Empty means sell everything
  status text not null default 'waiting' check (status in ('waiting','done','cancelled')),
  shares bigint check (shares >= 0),
  paid bigint check (paid >= 0), -- what a sale paid
  price bigint,
  created_at timestamptz not null default clock_timestamp(),
  done_at timestamptz,
  check (kind = 'sell' or amount is not null),
  check ((status = 'done') = (shares is not null and price is not null and done_at is not null)),
  check ((kind = 'sell' and status = 'done') = (paid is not null))
);
create index fund_orders_waiting on fund_orders (id) where status = 'waiting';
create index fund_orders_user on fund_orders (user_id, id);

create table fund_holdings (
  user_id bigint primary key references users,
  shares bigint not null check (shares >= 0),
  cost bigint not null check (cost >= 0) -- what was put in for the shares still held
);
