-- A chore can go out once a week instead of every day. 0 is Sunday. Empty means every day.
alter table chores add daily_day smallint check (daily_day between 0 and 6);
