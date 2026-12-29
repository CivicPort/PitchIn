-- The super admin's side: who they are, what state each family is in, and a log of every change they make.
alter table families
  add status text not null default 'trial' check (status in ('trial','active','overdue','paused','canceled')),
  add note text not null default '' check (length(note) <= 200), -- shown to the parents while the family is paused
  add email text check (length(email) between 5 and 200), -- of the parent who signed up. Kids never give one
  add deleted_at timestamptz; -- cannot be used from then on, and erased 30 days later
update families set status='active' where schema_name='public';

create table admins (
  id bigint generated always as identity primary key,
  name text not null unique check (name ~ '^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$'),
  pass text, -- empty until they choose a password with the code
  code_hash bytea,
  code_expires_at timestamptz
);
create table admin_sessions (
  token_hash bytea primary key,
  admin_id bigint not null references admins on delete cascade,
  expires_at timestamptz not null
);
create table log (
  id bigint generated always as identity primary key,
  who text not null,
  family text not null default '', -- its name, so the line still makes sense after the family is erased
  what text not null,
  created_at timestamptz not null default now()
);
create table settings (
  one boolean primary key default true check (one),
  signups boolean not null default false -- whether parents can start a new family themselves
);
insert into settings default values;
