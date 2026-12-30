-- A chore can go out on several days of the week, and to several people who each do it.
-- daily_days: 0 is Sunday, empty means every day. daily_people: who does it when daily is 'some'.
-- They take the place of daily_day and daily_for, which nothing uses any more.
alter table chores drop constraint chores_daily_check,
  add daily_days smallint[] check (cardinality(daily_days) > 0 and daily_days <@ '{0,1,2,3,4,5,6}'),
  add daily_people bigint[];
update chores set daily_days = array[daily_day] where daily_day is not null;
update chores set daily = 'some', daily_people = array[daily_for], daily_for = null where daily = 'one';
alter table chores add constraint chores_daily_check check (daily in ('no','mix','all','some')),
  add constraint chores_daily_people_check check ((daily = 'some') = (coalesce(cardinality(daily_people), 0) > 0));
