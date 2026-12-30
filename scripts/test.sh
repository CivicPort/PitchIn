#!/bin/sh
# Runs the tests against a throwaway Postgres container.
# Each test file gets its own database, so the files can run at the same time.
set -eu
name=pitchin-test-db
base=postgres://pitchin:pitchin@127.0.0.1:55432
export CHALLENGE_SECONDS=3600
docker rm -f "$name" "$name-2" >/dev/null 2>&1 || true
logs=$(mktemp -d)
# The app signs in the way a hosted database allows: it owns its database and can make roles, but is no superuser.
server() { # name, port
  docker run -d --name "$1" -e POSTGRES_PASSWORD=pitchin -p "127.0.0.1:$2:5432" --tmpfs /var/lib/postgresql/data postgres:17-alpine >/dev/null
  until docker exec "$1" psql -q -h 127.0.0.1 -U postgres -c "create role pitchin login createdb createrole password 'pitchin'" 2>/dev/null; do sleep 0.3; done
  docker exec "$1" createdb -U postgres -O pitchin pitchin
}
trap 'docker rm -f "$name" "$name-2" >/dev/null; rm -rf "$logs"' EXIT
# Database roles belong to the whole server, and two files make families, so one of them gets a server of its own.
server "$name" 55432
server "$name-2" 55433
DATABASE_URL=$base/pitchin node src/migrate.ts
# Families start with chores on. Most tests are about money, and turn chores on themselves.
docker exec "$name" psql -q -U pitchin -c 'update play_settings set chores=false'
DATABASE_URL=${base%2}3/pitchin node src/migrate.ts >/dev/null

pids=""
for f in test/*.test.ts; do
  db=$(basename "$f" .test.ts)
  if [ "$db" = platform ]; then url=${base%2}3/pitchin; else
    docker exec "$name" createdb -U pitchin -T pitchin "$db"
    url=$base/$db
  fi
  DATABASE_URL=$url node --test "$f" >"$logs/$db" 2>&1 &
  pids="$pids $!"
done
bad=0
for p in $pids; do wait "$p" || bad=1; done
cat "$logs"/*
exit $bad
