-- A loan can be covered by several things at once: savings, bonds and shares in any of the funds.
create table loan_pledges (
  id bigint generated always as identity primary key,
  loan_id bigint not null references loans on delete cascade,
  kind text not null check (kind in ('savings','bond','steady','market','wild')),
  bond_id bigint references bonds,
  covers bigint not null check (covers > 0), -- how much of the loan this stands for, in units
  cover smallint not null check (cover between 100 and 300), -- in percent, as it was when they asked
  locked bigint check (locked > 0), -- savings in units, a whole bond, or shares. Empty until a parent says yes
  check ((kind = 'bond') = (bond_id is not null)),
  unique nulls not distinct (loan_id, kind, bond_id)
);
create index loan_pledges_bond on loan_pledges (bond_id) where bond_id is not null;
insert into loan_pledges (loan_id, kind, bond_id, covers, cover, locked)
  select id, pledge, pledge_bond, borrowed * 100000, cover, pledge_amount from loans
  where pledge is not null and status in ('waiting','open');
alter table loans drop column pledge, drop column pledge_amount, drop column pledge_bond, drop column cover;
