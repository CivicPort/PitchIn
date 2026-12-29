-- The app is now called Pitch In. A name the family chose themselves stays as it is.
alter table play_settings alter app_name set default 'Pitch In';
update play_settings set app_name = 'Pitch In' where app_name = 'pitchin';
