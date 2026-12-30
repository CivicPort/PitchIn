-- A fee, charged once, when a loan is not paid back in time. Whether interest
-- stops at half of what was borrowed is now a choice, and off for new loans. Loans people already have keep the terms they agreed to.
alter table play_settings add loan_cap boolean not null default false;
alter table loans add capped boolean not null default true;
alter table loans alter capped set default false;
alter table play_settings add loan_late smallint not null default 5 check (loan_late between 0 and 60); -- minutes, 0 is none
alter table loans
  add late_fee smallint not null default 0 check (late_fee between 0 and 60), -- what they agreed to, in minutes
  add fee bigint not null default 0, -- what was charged, in units
  add reduced bigint not null default 0 check (reduced >= 0); -- what a parent took off, in units
do $$
declare old text;
begin
  for old in select conname from pg_constraint where conrelid='loans'::regclass and contype='c'
    and (pg_get_constraintdef(oid) like '%interest) - paid%' or pg_get_constraintdef(oid) like '%50000%')
  loop
    execute format('alter table loans drop constraint %I', old);
  end loop;
end $$;
alter table loans
  add constraint loans_owed_adds_up
    check (status not in ('open','paid') or owed = borrowed * 100000::bigint + interest + fee - reduced - paid),
  add constraint loans_interest_check check (interest >= 0 and (not capped or interest <= borrowed * 50000::bigint)),
  add constraint loans_fee_once check (fee in (0, late_fee * 100000::bigint));
