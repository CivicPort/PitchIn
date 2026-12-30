-- Prices can rise by a different amount each month, and now and then fall a little, around the percent the admin set.
alter table play_settings add prices_vary boolean not null default false;
-- What prices really did each month since rising prices was turned on, in percent.
create table price_changes (
  at timestamptz primary key,
  percent double precision not null
);
