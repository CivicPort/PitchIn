-- A tablet the whole family shares. It shows everyone, and each person opens their own pages for a short while.
-- Only a hash of its token is kept. Removing it ends what is open on it.
create table tablets (
  id bigint generated always as identity primary key,
  token_hash bytea not null unique,
  name text not null check (length(name) between 1 and 30),
  created_at timestamptz not null default now(),
  used_at timestamptz
);
alter table sessions add tablet_id bigint references tablets on delete cascade;
-- How a kid opens their pages there. Parents always need their password. A PIN works nowhere else.
-- pin_tries: wrong ones since the last right one.
alter table users
  add tablet_way text not null default 'password' check (tablet_way in ('password', 'pin', 'tap')),
  add pin text,
  add pin_tries int not null default 0,
  add pin_locked_until timestamptz,
  add constraint users_pin_check check ((tablet_way = 'pin') = (pin is not null));
