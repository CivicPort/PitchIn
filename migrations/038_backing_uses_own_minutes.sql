-- A parent who plays backs a bet with their own minutes. They leave the parent when promised, go to the person who does
-- it, and come back if nothing is paid. Promises made before this put nothing in, so paid_in starts at 0.
alter table backings add paid_in bigint not null default 0 check (paid_in between 0 and amount);
alter table transfers drop constraint transfers_kind_check,
  add constraint transfers_kind_check check (kind in ('credit','order','cancel','close','payout','earned','reward','refund',
    'removed','jar','jar_back','bank_in','bank_out','bond_in','bond_out','fund_in','fund_out','fund_back','badge',
    'loan_down','loan_pay','adjust','bet_in','bet_out','match','back_in','back_out'));
