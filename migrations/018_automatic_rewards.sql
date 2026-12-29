-- A reward can be redeemed on the spot, without waiting for an admin.
alter table rewards add automatic boolean not null default false;
