-- A parent can add or take away someone's minutes, and has to say why. Both show in that person's ledger.
alter table transfers drop constraint transfers_kind_check,
  add constraint transfers_kind_check check (kind in ('credit','order','cancel','close','payout','earned','reward','refund',
    'removed','jar','jar_back','bank_in','bank_out','bond_in','bond_out','fund_in','fund_out','fund_back','badge',
    'loan_down','loan_pay','adjust')),
  add note text check (length(note) between 2 and 60),
  add by_user bigint references users,
  add constraint adjust_says_why check (kind <> 'adjust' or (note is not null and by_user is not null));
