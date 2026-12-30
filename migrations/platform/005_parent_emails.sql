-- Each parent's own email address, to log in with and to get password links at. It is kept here and not in the family's
-- tables, because one address may belong to only one parent among all families. Kids never give one.
create table parent_emails (
  email text primary key check (email = lower(email) and length(email) between 5 and 200),
  family_id bigint not null references families on delete cascade,
  user_id bigint not null,
  unique (family_id, user_id)
);
-- Until now a family had one address. Where there is one parent, it is theirs. Elsewhere links still go to it until each
-- parent adds their own.
do $$
declare
  f record;
  parent bigint;
begin
  for f in select id, schema_name, email from families where email is not null and deleted_at is null order by id loop
    execute format('select min(id) from %I.users where role=''admin'' and not is_bot having count(*)=1', f.schema_name)
      into parent;
    if parent is not null then
      insert into parent_emails values (lower(f.email), f.id, parent) on conflict do nothing;
    end if;
  end loop;
end $$;
