-- Collateral: savings or fund shares someone promises for a loan. They stay locked until it is paid, and pay it when it is late.
alter table play_settings add loan_collateral boolean not null default false;
alter table loans
  drop constraint loans_down_check,
  add constraint loans_down_check check (down >= 0),
  add pledge text check (pledge in ('savings','steady','market','wild')),
  add pledge_amount bigint check (pledge_amount > 0), -- what is locked while the loan is open: units of savings, or shares
  add pledge_paid bigint not null default 0 check (pledge_paid >= 0); -- what it paid of a late loan, in units
