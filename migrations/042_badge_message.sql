-- What a parent wrote when giving a badge.
alter table badges_given add message text not null default '' check (length(message) <= 200);
