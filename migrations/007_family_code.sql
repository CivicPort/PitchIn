-- One reusable code that lets the family sign up as members. Null means sign-up with it is off.
-- Kept readable so admins can look it up again. It can only create a member with nothing in their wallet.
alter table play_settings add family_code text check (family_code ~ '^[A-Z2-9]{8}$');
