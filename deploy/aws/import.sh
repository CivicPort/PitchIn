# Runs inside AWS, because nothing outside can reach the database. Fills a new, empty Pitch In with a backup made elsewhere.
set -eu
printf '%s\n' "$DATABASE_CA" > /tmp/ca.pem
export PGSSLMODE=verify-full PGSSLROOTCERT=/tmp/ca.pem
sql() { psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -qAtc "$1"; }
if [ "$(sql "select to_regclass('platform.families') is not null")" = t ] && [ "$(sql 'select count(*) from platform.families')" != 0 ]; then
  echo "There are families here already, so nothing was changed."; exit 1
fi
wget -qO /tmp/pitchin.dump "$DUMP_URL"
pg_restore -f /dev/null /tmp/pitchin.dump # check that every row can be read before touching anything
sql 'drop schema if exists platform cascade; drop schema public cascade; create schema public'
pg_restore -x -O --exit-on-error --single-transaction -d "$DATABASE_URL" /tmp/pitchin.dump
echo "Imported $(sql 'select count(*) from platform.families') families."
