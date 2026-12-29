-- Badges parents make themselves and hand to a child, with bonus minutes if they like.
create table family_badges (
  id bigint generated always as identity primary key,
  name text not null check (length(name) between 2 and 30),
  about text not null default '' check (length(about) <= 80), -- what it is for
  minutes smallint not null default 0 check (minutes between 0 and 600),
  active boolean not null default true
);
create table badges_given (
  id bigint generated always as identity primary key,
  user_id bigint not null references users,
  badge_id bigint not null references family_badges,
  name text not null, -- as it was when given, along with the next two
  about text not null,
  minutes smallint not null,
  given_by bigint not null references users,
  created_at timestamptz not null default now()
);
create index badges_given_user on badges_given (user_id);
alter table transfers drop constraint transfers_kind_check,
  add constraint transfers_kind_check check (kind in ('credit','order','cancel','close','payout','earned','reward','refund',
    'removed','jar','jar_back','bank_in','bank_out','bond_in','bond_out','fund_in','fund_out','fund_back','badge'));
