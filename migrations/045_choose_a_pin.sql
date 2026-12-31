-- 'new': no parent has chosen yet, so the kid types their password once on a family tablet and then picks a PIN.
-- 'password' now only means that a parent wants it that way.
alter table users drop constraint users_tablet_way_check,
  add constraint users_tablet_way_check check (tablet_way in ('new', 'password', 'pin', 'tap')),
  alter tablet_way set default 'new';
update users set tablet_way='new' where tablet_way='password';
