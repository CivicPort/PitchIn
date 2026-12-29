-- Minutes are earned by doing chores, never given away, and can be spent on rewards.
-- A loss only costs minutes already earned, so nobody ends up owing chores.
alter table transfers drop constraint transfers_kind_check,
  add check (kind in ('credit','order','cancel','close','payout','earned','reward','refund','removed'));

-- Take back free starting minutes that are still unspent, through the ledger like any other change.
do $$
declare a record; t bigint; house bigint := (select id from accounts where kind = 'issuance');
begin
  for a in select x.id, least(x.balance, s.start_minutes * 100000::bigint) amount from accounts x join users u on u.id = x.user_id, play_settings s
    where x.chores and x.kind = 'wallet' and u.chores_started and x.balance > 0 order by x.id
  loop
    insert into transfers (kind) values ('removed') returning id into t;
    insert into entries (transfer_id, account_id, amount) values (t, a.id, -a.amount), (t, house, a.amount);
  end loop;
end $$;

drop table chore_debts;
alter table chore_done drop counted;
alter table play_settings drop start_minutes;
alter table users drop chores_started;

create table rewards (
  id bigint generated always as identity primary key,
  name text not null check (length(name) between 2 and 60),
  minutes smallint not null check (minutes between 1 and 600),
  active boolean not null default true
);
insert into rewards (name, minutes) values ('Pick what is for dinner', 15), ('Skip a chore', 20), ('30 minutes of screen time', 30), ('Stay up 30 minutes later', 45);

create table reward_claims (
  id bigint generated always as identity primary key,
  user_id bigint not null references users,
  name text not null,
  minutes smallint not null check (minutes > 0),
  status text not null default 'waiting' check (status in ('waiting','given','returned')),
  decided_by bigint references users,
  created_at timestamptz not null default now()
);
create index reward_claims_user on reward_claims (user_id);
