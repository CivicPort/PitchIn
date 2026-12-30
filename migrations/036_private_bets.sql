-- A bet about someone can be kept from the rest of the family. That person, parents, and whoever decides it still see it.
alter table questions add private boolean not null default false,
  add check (not private or about_id is not null);
