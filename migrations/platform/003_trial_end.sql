-- When a trial ends. The family is paused from then on, until its status or this date is changed. Empty means no end.
alter table families add trial_ends_at timestamptz;
