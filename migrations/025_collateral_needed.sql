-- How much collateral a loan needs, in percent of what is borrowed: 150 locks one and a half times the loan.
alter table play_settings
  add loan_cover_savings smallint not null default 100 check (loan_cover_savings between 100 and 300),
  add loan_cover_shares smallint not null default 150 check (loan_cover_shares between 100 and 300);
alter table loans add cover smallint check (cover between 100 and 300); -- what they agreed to, when they promised something
update loans set cover = case when pledge='savings' then 100 else 150 end where pledge is not null;
-- A whole bond can be promised too. If it ends first, what is needed moves to savings and stays locked there.
alter table loans
  drop constraint loans_pledge_check,
  add constraint loans_pledge_check check (pledge in ('savings','bond','steady','market','wild')),
  add pledge_bond bigint references bonds,
  add constraint loans_which_bond check ((pledge is not distinct from 'bond') = (pledge_bond is not null));
