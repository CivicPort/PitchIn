#!/bin/sh
# Runs the tests against a throwaway Postgres container.
# Each test file gets its own database, so the files can run at the same time.
set -eu
name=betlocal-test-db
base=postgres://betlocal:betlocal@127.0.0.1:55432
export SETUP_CODE=test-setup-code CHALLENGE_SECONDS=3600
docker rm -f "$name" >/dev/null 2>&1 || true
docker run -d --name "$name" -e POSTGRES_USER=betlocal -e POSTGRES_PASSWORD=betlocal -e POSTGRES_DB=betlocal \
  -p 127.0.0.1:55432:5432 --tmpfs /var/lib/postgresql/data postgres:17-alpine >/dev/null
logs=$(mktemp -d)
trap 'docker rm -f "$name" >/dev/null; rm -rf "$logs"' EXIT
DATABASE_URL=$base/betlocal node src/migrate.ts

pids=""
for f in test/*.test.ts; do
  db=$(basename "$f" .test.ts)
  docker exec "$name" createdb -U betlocal -T betlocal "$db"
  DATABASE_URL=$base/$db node --test "$f" >"$logs/$db" 2>&1 &
  pids="$pids $!"
done
bad=0
for p in $pids; do wait "$p" || bad=1; done
cat "$logs"/*
exit $bad
