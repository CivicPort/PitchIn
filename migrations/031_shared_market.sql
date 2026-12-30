-- With many families, the real market comes from one key that the super admin sets, so a family needs none of its own.
alter table play_settings drop constraint real_market_needs_key;
