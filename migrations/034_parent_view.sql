-- A parent sees how the kids are doing. Only one who plays too also has chores, savings and bets of their own.
alter table users
  add i_play boolean not null default false,
  add color text check (color in ('teal','blue','purple','pink','green','orange')); -- of their minutes card. Empty is yellow
update users u set i_play=true where role='admin' and not is_bot and (
  exists (select 1 from accounts a join entries e on e.account_id=a.id where a.user_id=u.id and a.chores)
  or exists (select 1 from chore_done where user_id=u.id));

-- When a bond was paid back, to show what someone had on any day.
alter table bonds add closed_at timestamptz;
update bonds b set closed_at=case when status='paid' then ends_at else coalesce(
  (select min(t.created_at) from transfers t join entries e on e.transfer_id=t.id join accounts a on a.id=e.account_id
    where t.kind='bond_out' and a.user_id=b.user_id and e.amount=b.paid and t.created_at>=b.bought_at), ends_at) end
  where status<>'open';
alter table bonds add constraint closed_bonds_say_when check ((status='open') = (closed_at is null));
