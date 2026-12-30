-- A bet of minutes no longer needs someone on the other side. The minutes go in when it is made, and a right answer pays
-- new ones. What is lost stays lost, and everyone can see their own total.
create table bets (
  id bigint generated always as identity primary key,
  user_id bigint not null references users,
  question_id bigint not null references questions,
  outcome smallint not null check (outcome between 0 and 7), -- counted like questions.result
  amount bigint not null check (amount > 0),
  pays bigint not null check (pays > amount), -- what a right answer pays, with the bet itself in it
  status text not null default 'open' check (status in ('open','won','lost','returned')),
  key uuid not null, -- the same tap sent twice makes one bet
  created_at timestamptz not null default clock_timestamp(),
  ended_at timestamptz,
  unique (user_id, key),
  check ((status = 'open') = (ended_at is null))
);
create index bets_question on bets (question_id);
alter table transfers drop constraint transfers_kind_check,
  add constraint transfers_kind_check check (kind in ('credit','order','cancel','close','payout','earned','reward','refund',
    'removed','jar','jar_back','bank_in','bank_out','bond_in','bond_out','fund_in','fund_out','fund_back','badge',
    'loan_down','loan_pay','adjust','bet_in','bet_out'));
