-- Codes that let someone choose a new password. Each works once, for an hour. Only a hash is kept.
create table resets (
  code_hash bytea primary key,
  user_id bigint not null references users,
  expires_at timestamptz not null default now() + interval '1 hour'
);
