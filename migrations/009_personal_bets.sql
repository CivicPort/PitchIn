-- Bets about a person, a limit on what anyone can lose in one market, a way to end betting, and a name for the app.
alter table play_settings
  add betting boolean not null default true,
  add bet_cap smallint not null default 30 check (bet_cap between 1 and 600), -- minutes, for new markets
  add app_name text not null default 'pitchin' check (length(app_name) between 2 and 30),
  add check (betting or chores); -- with cash there would be nothing left to do
alter table questions
  add about_id bigint references users,
  add max_stake smallint check (max_stake between 1 and 600), -- minutes. Null means no limit, as in cash markets
  add check (about_id is null or (chores and about_id <> resolver_id and about_id <> reviewer_id));
