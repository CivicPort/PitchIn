-- How much of a backing the person it is for has been told about, so the good news shows once, on any of their devices.
alter table backings add told bigint not null default 0 check (told between 0 and amount);
