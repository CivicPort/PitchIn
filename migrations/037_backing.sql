-- A parent can promise extra minutes on top of what someone wins by betting on themselves. Nothing leaves the parent,
-- and a missed goal costs only the person's own bet.
create table backings (
  question_id bigint not null references questions,
  parent_id bigint not null references users,
  amount bigint not null check (amount > 0),
  status text not null default 'open' check (status in ('open','paid','unused')),
  created_at timestamptz not null default clock_timestamp(),
  primary key (question_id, parent_id)
);
alter table transfers drop constraint transfers_kind_check,
  add constraint transfers_kind_check check (kind in ('credit','order','cancel','close','payout','earned','reward','refund',
    'removed','jar','jar_back','bank_in','bank_out','bond_in','bond_out','fund_in','fund_out','fund_back','badge',
    'loan_down','loan_pay','adjust','bet_in','bet_out','match'));
