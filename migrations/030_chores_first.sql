-- A family starts with chores and minutes. One that people already use keeps what it has.
update play_settings set chores=true where not exists (select 1 from users where not is_bot);
