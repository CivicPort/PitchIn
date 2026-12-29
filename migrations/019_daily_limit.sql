-- How many times a day one person can be paid for a chore. Vacuuming twice does not count twice, but dishes might.
alter table chores add per_day smallint not null default 1 check (per_day between 1 and 10);
