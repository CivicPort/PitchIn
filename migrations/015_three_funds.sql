-- Three funds with different risks. Everything people had so far was in the market fund, and stays there.
create table funds (
  id text primary key check (id in ('steady','market','wild')),
  price bigint not null default 1000000 check (price > 0) -- ledger units for one whole share
);
insert into funds (id, price) select 'market', fund_price from play_settings;
insert into funds (id) values ('steady'), ('wild');
alter table play_settings drop column fund_price;

alter table fund_orders add fund text not null default 'market' references funds;
alter table fund_orders alter fund drop default;

alter table fund_prices add fund text not null default 'market' references funds;
alter table fund_prices alter fund drop default,
  drop constraint fund_prices_pkey, add primary key (fund, at);

alter table fund_holdings add fund text not null default 'market' references funds;
alter table fund_holdings alter fund drop default,
  drop constraint fund_holdings_pkey, add primary key (user_id, fund);
