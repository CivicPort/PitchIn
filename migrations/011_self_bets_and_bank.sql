-- A middle setting for betting: people can only bet on themselves.
alter table play_settings
  add self_only boolean not null default false,
  add check (not self_only or (betting and chores));

-- The Bank: minutes left in it grow a little every month. Off until an admin turns it on.
alter table play_settings
  add bank boolean not null default false,
  add bank_rate smallint not null default 5 check (bank_rate between 1 and 20), -- percent a month
  add bank_paid_until timestamptz not null default now(); -- growth has been added up to here

alter table transfers drop constraint transfers_kind_check,
  add constraint transfers_kind_check check (kind in ('credit','order','cancel','close','payout','earned','reward','refund',
    'removed','jar','jar_back','bank_in','bank_out'));

-- What someone has in the Bank is the sum of their rows. Amounts are in ledger units, 100,000 to a minute.
create table bank_moves (
  id bigint generated always as identity primary key,
  user_id bigint not null references users,
  kind text not null check (kind in ('in','out','growth')),
  amount bigint not null check ((kind = 'out') = (amount < 0) and amount <> 0),
  created_at timestamptz not null default clock_timestamp()
);
create index bank_moves_user on bank_moves (user_id, id);
