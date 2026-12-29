#!/bin/sh
# Runs the tests against a throwaway Postgres container.
# Each test file gets its own database, so the files can run at the same time.
set -eu
name=pitchin-test-db
base=postgres://pitchin:pitchin@127.0.0.1:55432
export CHALLENGE_SECONDS=3600
docker rm -f "$name" "$name-2" >/dev/null 2>&1 || true
docker run -d --name "$name" -e POSTGRES_USER=pitchin -e POSTGRES_PASSWORD=pitchin -e POSTGRES_DB=pitchin \
  -p 127.0.0.1:55432:5432 --tmpfs /var/lib/postgresql/data postgres:17-alpine >/dev/null
logs=$(mktemp -d)
# Database roles belong to the whole server, and two files make families, so one of them gets a server of its own.
docker run -d --name "$name-2" -e POSTGRES_USER=pitchin -e POSTGRES_PASSWORD=pitchin -e POSTGRES_DB=pitchin \
  -p 127.0.0.1:55433:5432 --tmpfs /var/lib/postgresql/data postgres:17-alpine >/dev/null
trap 'docker rm -f "$name" "$name-2" >/dev/null; rm -rf "$logs"' EXIT
DATABASE_URL=$base/pitchin node src/migrate.ts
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
