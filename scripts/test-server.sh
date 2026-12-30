#!/bin/sh
# Proves the one-server setup on this computer, with a throwaway copy: HTTPS, the full run-through, a backup to storage
# that speaks S3, a restore, and a move to a hosted database that only allows encrypted connections, as on AWS.
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
export ENV_FILE="$tmp/server.env" MAIL_ENV="$tmp/mail.env" BACKUP_ENV="$tmp/backup.env" PROJECT=pitchin-server-test IMAGE=pitchin:server-test
export COMPOSE_FILE=compose.yaml:deploy/server/compose.yaml
server() { sh deploy/server/server.sh "$@" 2>"$tmp/progress" || { cat "$tmp/progress"; return 1; }; }
dc() { docker-compose --env-file "$ENV_FILE" "$@"; }
q() { dc exec -T postgres psql -U pitchin -Atc "$1"; }
clean() {
  docker rm -f "$PROJECT-s3" "$PROJECT-hosted" >/dev/null 2>&1 || true
  dc down -v >/dev/null 2>&1 || true
  [ -z "${file:-}" ] || rm -f "backups/$file"
  rm -rf "$tmp"
}
trap clean EXIT
if docker volume inspect "${PROJECT}_data" >/dev/null 2>&1; then echo "An earlier test copy is still here. Remove the ${PROJECT} volumes first."; trap - EXIT; exit 1; fi

SITE=localhost WEB_PORT=18095 HTTP_PORT=18080 HTTPS_PORT=18443 server up >/dev/null
echo "ok   the server starts"
printf '%s\n' CHALLENGE_SECONDS=2 APPROVE_FROM_USD=60 MAX_DAILY_USD=1000000 MAX_AT_STAKE_USD=100000 ALSO=old.localhost >> "$ENV_FILE"
# Storage that speaks S3, in place of DigitalOcean Spaces or Amazon S3.
docker run -d --name "$PROJECT-s3" --network "${PROJECT}_default" --network-alias storage "$PROJECT-backups" \
  sh -c "mkdir -p /tmp/store/test && exec rclone serve s3 --addr :9000 --auth-key test-only-key,test-only-secret /tmp/store" >/dev/null
printf '%s\n' BUCKET=test S3_ENDPOINT=http://storage:9000 S3_ACCESS_KEY_ID=test-only-key S3_SECRET_ACCESS_KEY=test-only-secret > "$BACKUP_ENV"
server up >/dev/null
echo "ok   an update keeps the data and takes new settings"

dc exec -T caddy cat /data/caddy/pki/authorities/local/root.crt > "$tmp/root.crt"
site=https://localhost:18443
curl -fsS --cacert "$tmp/root.crt" -D "$tmp/headers" -o /dev/null "$site/"
grep -qi '^strict-transport-security' "$tmp/headers"
[ "$(curl -s -o /dev/null -w '%{http_code}' http://localhost:18080/)" = 308 ] || { echo "plain http is not sent to https"; exit 1; }
[ "$(curl -s --cacert "$tmp/root.crt" --resolve old.localhost:18443:127.0.0.1 -o /dev/null -w '%{http_code} %{redirect_url}' https://old.localhost:18443/bank)" = "301 https://localhost/bank" ] || { echo "the old address does not lead to the new one"; exit 1; }
echo "ok   https only, and other addresses lead to the main one"
code=$(dc exec -T worker node src/families.ts add run-home 2>/dev/null | cut -f2)
schema=$(q "select schema_name from platform.families where name='run-home'")
SIMPLE=1 BASE_URL=$site NODE_EXTRA_CA_CERTS="$tmp/root.crt" FAMILY=run-home FAMILY_SCHEMA=$schema SETUP_CODE=$code node scripts/e2e.ts > "$tmp/run" 2>&1 || { tail -20 "$tmp/run"; exit 1; }
tail -1 "$tmp/run"

dc stop worker >/dev/null 2>&1 # so nothing changes between the backup and the checks
sums="select (select count(*) from $schema.users), (select sum(balance) from $schema.accounts), (select count(*) from $schema.trades), (select count(*) from $schema.entries), (select count(*) from platform.families)"
before=$(q "$sums"); server backup-now
file=$(server backups | sort | tail -1); server fetch "$file" >/dev/null
q "insert into $schema.audits (problems) values ('[\"after the backup\"]')" >/dev/null
echo restore | server restore "backups/$file" > "$tmp/restore" 2>&1 || { cat "$tmp/restore"; exit 1; }
rm -f "$(sed -n 's/.*Saved \(backups\/simple-[^ ]*\).*/\1/p' "$tmp/restore")" # the safety copy it made first
[ "$(q "$sums")" = "$before" ] || { echo "restored data differs"; exit 1; }
[ "$(q "select count(*) from $schema.audits where problems::text like '%after the backup%'")" = 0 ] || { echo "later rows survived"; exit 1; }
echo "ok   a backup from storage restores: $before"

# A database like the ones AWS and DigitalOcean host: its own certificate, no unencrypted connections, no superuser.
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -keyout "$tmp/db.key" -out "$tmp/db.crt" -subj /CN=hosted -addext "subjectAltName=DNS:hosted" 2>/dev/null
docker create --name "$PROJECT-hosted" --network "${PROJECT}_default" --network-alias hosted -e POSTGRES_PASSWORD=test-only postgres:17-alpine \
  sh -c 'chown postgres /db.key && chmod 600 /db.key && exec docker-entrypoint.sh postgres -c ssl=on -c ssl_cert_file=/db.crt -c ssl_key_file=/db.key' >/dev/null
docker cp "$tmp/db.key" "$PROJECT-hosted:/db.key" >/dev/null 2>&1; docker cp "$tmp/db.crt" "$PROJECT-hosted:/db.crt" >/dev/null 2>&1
docker start "$PROJECT-hosted" >/dev/null
h() { docker exec "$PROJECT-hosted" "$@"; }
n=0; until h psql -q -h 127.0.0.1 -U postgres -c "create role app login createdb createrole password 'test-only'" 2>/dev/null; do n=$((n + 1)); [ $n -lt 100 ] || exit 1; sleep 0.3; done
h createdb -U postgres -O app pitchin
h sh -c 'sed -i "s/^host /hostssl /" "$PGDATA/pg_hba.conf"' && h psql -qU postgres -c 'select pg_reload_conf()' >/dev/null
app() { docker run --rm --network "${PROJECT}_default" -e FAMILIES=many -e DATABASE_URL=postgres://app:test-only@hosted:5432/pitchin "$@"; }
app "$IMAGE" node src/migrate.ts >/dev/null 2>&1 && { echo "an unchecked connection was accepted"; exit 1; }
migrate() { app -e DATABASE_CA="$(cat "$tmp/db.crt")" "$IMAGE" node src/migrate.ts; }
migrate >/dev/null # AWS starts out empty, with its tables made
docker exec -d "$PROJECT-s3" rclone serve http --addr :9001 /tmp/store/test
import() { app -e DATABASE_CA="$(cat "$tmp/db.crt")" -e DUMP_URL="http://storage:9001/pitchin/$file" postgres:17-alpine sh -c "$(cat deploy/aws/import.sh)"; }
import; migrate
import > "$tmp/again" 2>&1 && { echo "an import replaced families"; exit 1; }
grep -q "nothing was changed" "$tmp/again" || { cat "$tmp/again"; exit 1; }
[ "$(h psql -U postgres -d pitchin -Atc "$sums")" = "$before" ] || { echo "moved data differs"; exit 1; }
app -e DATABASE_CA="$(cat "$tmp/db.crt")" "$IMAGE" node --input-type=module -e '
  const { inFamily, pool } = await import("/app/src/db.ts"); const { familyByName } = await import("/app/src/families.ts"); const { audit } = await import("/app/src/ledger.ts")
  await inFamily(await familyByName("run-home"), async () => {
    const problems = await audit(pool); if (problems.length) throw new Error(problems.join())
    await pool.query("select 1 from platform.families").then(() => { throw new Error("a family can read the list of families") }, e => { if (e.code !== "42501") throw e })
  }); process.exit(0)'
echo "ok   the same backup moves to a hosted database, and families stay apart"
echo "The one-server setup passed."
