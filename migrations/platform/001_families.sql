-- The list of families, used only when one copy of the app holds many. It has a schema of its own, which no family's
-- database role can open. Each family has its own full set of tables in the schema named here.
create table families (
  id bigint generated always as identity primary key,
  name text not null unique check (name ~ '^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$'), -- typed when signing in
  schema_name text not null unique check (schema_name ~ '^(public|family_[0-9]+)$'),
  setup_hash bytea, -- of the code that lets the first person sign up as the family's admin
  created_at timestamptz not null default now()
);
