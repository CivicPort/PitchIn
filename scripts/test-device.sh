#!/bin/sh
# Runs the updater of a device on this computer, with a throwaway key, throwaway data and releases served from a folder:
# a good version, one that was changed on the way, one that does not start, a power cut, and early versions.
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d); tmp=$(cd "$tmp" && pwd -P); export PITCHIN_HOME="$tmp/home" PROJECT=pitchin-device-test
port=18096; files=18097; site=http://127.0.0.1:$port; rel=$tmp/www/releases
fail() { echo "FAILED: $*"; tail -n 20 "$tmp/log" 2>/dev/null; cat "$PITCHIN_HOME/state/status.json" 2>/dev/null; exit 1; }
clean() {
  [ -z "${www:-}" ] || kill "$www" 2>/dev/null || true
  ids=$(docker ps -aqf "label=com.docker.compose.project=$PROJECT"); [ -z "$ids" ] || docker rm -f $ids >/dev/null 2>&1 || true
  docker volume rm "${PROJECT}_data" >/dev/null 2>&1 || true; docker network rm "${PROJECT}_default" >/dev/null 2>&1 || true
  for n in 9001 9002 9003 9004 9005; do docker image rm "pitchin:$n" "localhost/pitchin:$n" >/dev/null 2>&1 || true; done
  rm -rf "$tmp"
}
trap clean EXIT
up() { sh deploy/device/update.sh "$@" > "$tmp/log" 2>&1; }
is() { grep -q "\"result\":\"$2\"" "$PITCHIN_HOME/state/status.json" && [ "$(cat "$PITCHIN_HOME/version")" = "$1" ] || fail "expected version $1 and $2"; }
pg() { docker exec "$(docker ps -qf "label=com.docker.compose.project=$PROJECT" -f label=com.docker.compose.service=postgres)" psql -U pitchin -Atc "$1"; }
call() { curl -fsS -b "$tmp/jar" -c "$tmp/jar" -H 'x-pitchin: 1' -H 'content-type: application/json' "$@"; }
same() { [ "$(pg "$sums")" = "$before" ] || fail "the data changed"; curl -fsS "$site/readyz" >/dev/null || fail "the app is not up"; }
sums="select (select count(*) from users), (select string_agg(name||minutes, ',' order by id) from chores), (select count(*) from migrations)"

# --- a key, and five versions. The first is really built, the others are made from it.
mkdir -p "$PITCHIN_HOME/state" "$PITCHIN_HOME/asks" "$rel/latest" "$rel/download"; chmod 777 "$PITCHIN_HOME/asks"
ssh-keygen -q -t ed25519 -N '' -f "$tmp/key"; ssh-keygen -q -t ed25519 -N '' -f "$tmp/other"
printf 'pitchin namespaces="pitchin-release" %s\n' "$(cut -d' ' -f1,2 "$tmp/key.pub")" > "$PITCHIN_HOME/release.pub"
export RELEASE_KEY="$tmp/key" RELEASE_PUB="$PITCHIN_HOME/release.pub" RELEASES_DIR="$rel/download" OFFLINE=1
N=9001 sh scripts/release.sh build >/dev/null; mv "$rel/download/9001" "$rel/download/v9001"
pack() { # version, image
  d=$rel/download/v$1; mkdir -p "$d"; docker save "$2" | gzip -1 > "$d/pitchin-arm64.tar.gz"
  printf 'version=%s\nreleased=2026-12-30\nsha256=%s\n' "$1" "$(openssl dgst -sha256 -r "$d/pitchin-arm64.tar.gz" | cut -c1-64)" > "$d/release.txt"
  ssh-keygen -q -Y sign -f "$tmp/key" -n pitchin-release "$d/release.txt" 2>/dev/null
}
for n in 9002 9004 9005; do docker tag pitchin:9001 "pitchin:$n"; done
mkdir "$tmp/bad" # changes the data, and then does not start
echo "update chores set minutes = minutes + 100; create table broken (id int);" > "$tmp/bad/999_broken.sql"
printf '%s\n' 'FROM pitchin:9001' 'COPY 999_broken.sql /app/migrations/' 'CMD ["false"]' 'USER root' \
  'RUN echo "process.exit(1)" > /app/src/server.ts' 'USER 1000' > "$tmp/bad/Dockerfile"
docker build -q -t pitchin:9003 "$tmp/bad" >/dev/null
for n in 9002 9003 9004 9005; do pack $n "pitchin:$n" & done; wait
latest() { rm -rf "$rel/latest/download"; cp -R "$rel/download/v$1" "$rel/latest/download"; }
(cd "$tmp/www" && exec python3 -m http.server $files --bind 127.0.0.1 >/dev/null 2>&1) & www=$!
printf '%s\n' "RELEASES=http://127.0.0.1:$files/releases" "LIST=http://127.0.0.1:$files/list" > "$PITCHIN_HOME/device.env"
printf '%s\n' POSTGRES_PASSWORD=test-only DATABASE_URL=postgres://pitchin:test-only@postgres:5432/pitchin LISTEN=127.0.0.1 "WEB_PORT=$port" > "$PITCHIN_HOME/simple.env"

# --- the first install, from a folder
cp -R "$rel/download/v9001" "$tmp/fake"; rm "$tmp/fake/release.txt.sig"; ssh-keygen -q -Y sign -f "$tmp/other" -n pitchin-release "$tmp/fake/release.txt" 2>/dev/null
up from "$tmp/fake" && fail "installed a version someone else signed"
up from "$rel/download/v9001" || fail "the first install"; is 9001 updated
call -d '{"name":"Mom","password":"test-only-Mom"}' "$site/api/register" >/dev/null || fail "sign up"
before=$(pg "$sums"); same
echo "ok   a new device installs only what we signed"

# --- the nightly update
up nightly || fail "a night without releases"; is 9001 offline; same
latest 9002; call -X PUT -d '{"automatic":false}' "$site/api/admin/device" >/dev/null
up nightly; is 9001 waiting
call "$site/api/admin/device" | grep -q '"newest":9002.*"automatic":false' || fail "Settings does not show the new version"
call -X PUT -d '{"now":true}' "$site/api/admin/device" >/dev/null; [ -e "$PITCHIN_HOME/asks/now" ] || fail "Update now left no note"
up asked || fail "an update someone asked for"; is 9002 updated; same
[ ! -e "$PITCHIN_HOME/asks/now" ] && ls "$PITCHIN_HOME"/backups/update-*.dump "$PITCHIN_HOME"/backups/night-*.dump >/dev/null || fail "no backups"
call -X PUT -d '{"automatic":true}' "$site/api/admin/device" >/dev/null
echo "ok   it updates at night or when asked, keeps the data and makes backups"

latest 9001; up nightly; is 9002 current
latest 9004; printf x >> "$rel/latest/download/pitchin-arm64.tar.gz"
up nightly && fail "installed a changed download"; is 9002 refused; same
latest 9004; sed -i.old 's/^version=.*/version=9999/' "$rel/latest/download/release.txt"
up nightly && fail "installed a changed release"; is 9002 refused; same
echo "ok   an older, changed or unsigned version is not installed"

latest 9003; up nightly && fail "a broken version counted as good"; is 9002 undone; same
[ "$(pg "select to_regclass('broken') is null")" = t ] || fail "the broken version left something behind"
up nightly; is 9002 undone; grep -q Downloading "$tmp/log" && fail "tried the broken version again"
echo "ok   a version that does not start is undone, with the data as it was"

# --- early versions
echo '[{"tag_name": "v9004"}]' > "$tmp/www/list"
call -X PUT -d '{"beta":true}' "$site/api/admin/device" >/dev/null; up nightly || fail "early versions"; is 9004 updated; same
[ ! -e "$PITCHIN_HOME/versions/9001" ] && [ -e "$PITCHIN_HOME/versions/9002" ] || fail "old versions are not cleaned up"
echo "ok   early versions come only to a device that asked for them"

# --- the power goes out in the middle of an update
echo '[{"tag_name": "v9005"}]' > "$tmp/www/list"
sh deploy/device/update.sh nightly > "$tmp/log" 2>&1 & job=$!
n=0; until [ -e "$PITCHIN_HOME/updating" ]; do n=$((n + 1)); [ $n -lt 600 ] || fail "the update did not start"; sleep 0.1; done
kill -9 $job; wait $job 2>/dev/null || true; sleep 1
pg "update chores set minutes = minutes + 100" >/dev/null # as if the new version was half done
up start || fail "starting after a power cut"; is 9004 undone; same
up asked || fail "trying again"; is 9005 updated; same
echo "ok   an update cut short by a power cut is undone, and works the next time"
echo "Device updates passed."
