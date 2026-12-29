-- The market fund can follow the real stock market. That needs the internet, so it is off until an admin chooses it.
alter table play_settings
  add fund_real boolean not null default false,
  add fund_key text, -- the family's own Alpha Vantage key. Never sent to any page
  add fund_after timestamptz not null default now(), -- only days that closed after this still count
  add fund_look_at timestamptz not null default now(), -- when to look again
  add fund_looked_at timestamptz, -- the last time looking worked
  add fund_trouble text,
  add constraint real_market_needs_key check (fund_key is not null or not fund_real);
