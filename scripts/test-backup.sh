#!/bin/sh
# Proves that a backup restores, using the temporary test copy. Start it first with test-up.
set -eu
cd "$(dirname "$0")/.."; export NS=betlocal-test
q() { kubectl --context kind-betlocal -n "$NS" exec postgres-0 -- psql -U betlocal -Atc "$1"; }
sums="select (select count(*) from users), (select sum(balance) from accounts), (select count(*) from trades), (select count(*) from entries)"
mark="after backup $$ $(date +%s)"; before=$(q "$sums"); sh scripts/cluster.sh backup; f=$(ls -t backups/*.dump | head -1)
q "insert into audits (problems) values ('[\"$mark\"]')" >/dev/null
echo no | sh scripts/cluster.sh restore "$f" >/dev/null && { echo "restore ignored a no"; exit 1; }
head -c 2000 "$f" > backups/broken.dump
echo restore | sh scripts/cluster.sh restore backups/broken.dump >/dev/null 2>&1 && { echo "restore accepted a broken file"; exit 1; }
[ "$(q "$sums")" = "$before" ] || { echo "a broken file changed the data"; exit 1; }
echo restore | sh scripts/cluster.sh restore "$f" | tail -1
[ "$(q "$sums")" = "$before" ] || { echo "restored data differs"; exit 1; }
[ "$(q "select count(*) from audits where problems::text like '%$mark%'")" = 0 ] || { echo "later rows survived"; exit 1; }
[ "$(q "select count(*) from pg_trigger where tgname in ('entries_apply','entries_fixed','transfers_fixed')")" = 3 ] || { echo "ledger rules missing"; exit 1; }
echo "Backup and restore passed: $before"
