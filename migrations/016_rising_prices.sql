-- Rising prices: rewards cost a little more every month, so minutes that sit still buy less.
alter table play_settings
  add inflation boolean not null default false,
  add inflation_rate smallint not null default 3 check (inflation_rate between 1 and 10), -- percent a month
  add price_level double precision not null default 1 check (price_level between 1 and 10), -- what rewards cost compared with their list price
  add prices_rise_at timestamptz,
  add constraint rising_prices_have_a_date check (not inflation or prices_rise_at is not null);
