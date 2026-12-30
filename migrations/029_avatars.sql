-- What stands next to someone's name: one of the ready-made avatars, or photo-<version> when they put up a picture.
alter table users add avatar text check (length(avatar) <= 20);
create table photos (
  user_id bigint primary key references users,
  jpeg bytea not null check (length(jpeg) <= 100000)
);
