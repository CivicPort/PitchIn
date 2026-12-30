-- A little more than the loan is promised, to help with interest and the late fee. Families that never changed it move too.
alter table play_settings
  alter loan_cover_savings set default 105,
  add loan_wait smallint not null default 2 check (loan_wait between 0 and 52); -- weeks without borrowing after a late loan
update play_settings set loan_cover_savings = 105 where loan_cover_savings = 100;
