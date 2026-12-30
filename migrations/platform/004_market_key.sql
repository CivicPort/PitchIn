-- One key for the real market, which every family shares, and the days it brought.
alter table settings
  add market_key text, -- never sent to any page
  add market_look_at timestamptz not null default now(), -- when to look again
  add market_looked_at timestamptz, -- the last time looking worked
  add market_trouble text;
create table market_days (
  closed timestamptz primary key,
  change int not null -- in hundredths of a percent
);
