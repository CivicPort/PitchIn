#!/bin/sh
# Keeps a device such as a Raspberry Pi running and up to date. See docs/DEVICE.md.
#   start    at power on: finish or undo an update that was cut short, then start Pitch In
#   nightly  back up, look for a newer version, and install it unless parents turned that off
#   asked    the same, because someone pressed Update now
#   from DIR install the release in a folder, for a device without internet
# Everything is in one folder: versions/<number>/, version (the one in use), backups/, simple.env (passwords),
# device.env (where releases come from), release.pub (whose releases to trust), state/ and asks/.
set -eu
home=${PITCHIN_HOME:-/opt/pitchin}
export PITCHIN_HOME="$home" PROJECT="${PROJECT:-pitchin}" ENV_FILE="$home/simple.env"
RELEASES=https://github.com/CivicPort/betlocal/releases
LIST=https://api.github.com/repos/CivicPort/betlocal/releases?per_page=1
if [ -f "$home/device.env" ]; then . "$home/device.env"; fi
work=$home/download
say() { echo "$(date '+%F %T') $*"; }
now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
put() { printf '%s\n' "$2" > "$1.new"; sync; mv "$1.new" "$1"; } # a power cut leaves the old file or the new one, never half
get() { if [ -f "$1" ]; then cat "$1"; else echo "$2"; fi; }
version() { get "$home/version" 0; }

if docker compose version >/dev/null 2>&1; then compose() { docker compose "$@"; }; else compose() { docker-compose "$@"; }; fi
dc() { # version, then what to do
  v=$1; shift; d=$home/versions/$v
  IMAGE=pitchin:$v compose --project-directory "$d" -f "$d/compose.yaml" -f "$d/device.yaml" --env-file "$ENV_FILE" "$@" </dev/null
}
# The database is the same one whichever version runs.
pg() { docker exec -i "$(docker ps -qf "label=com.docker.compose.project=$PROJECT" -f label=com.docker.compose.service=postgres)" "$@"; }
sql() { pg psql -q -U pitchin -d postgres -v ON_ERROR_STOP=1 -Atc "$1" </dev/null; }

# What Settings shows. Every value is a number, a date or one of our own words.
status() { # result
  put "$home/state/status.json" "{\"version\":$(version),\"released\":\"$(get "$home/versions/$(version)/released" "")\",\"newest\":$(get "$home/newest" 0),\"checked\":\"$(get "$home/checked" "")\",\"updated\":\"$(get "$home/updated" "")\",\"result\":\"$1\"}"
}

backup() { # name. Prints the file. Keeps the newest 7 of each kind
  mkdir -p "$home/backups"; file=$home/backups/$1-$(date +%Y%m%d-%H%M%S).dump
  (umask 077; pg pg_dump -U pitchin -Fc pitchin </dev/null > "$file.part") || { rm -f "$file.part"; return 1; }
  pg sh -c 'pg_restore -f /dev/null; r=$?; cat >/dev/null; exit $r' < "$file.part" || { rm -f "$file.part"; return 1; }
  mv "$file.part" "$file"
  ls -t "$home/backups/$1"-*.dump | tail -n +8 | while read -r old; do rm -f "$old"; done
  echo "$file"
}

# --- looking for a newer version. Nothing is used before its signature is checked.
fetch() { curl -fsSL --proto '=https,http,file' --retry 3 --connect-timeout 20 "$@"; }
look() { # sets base, number, sum and released. 1: could not reach it. 2: it is not from us
  rm -rf "$work"; mkdir -p "$work"
  if [ -n "${1:-}" ]; then base=file://$1
  elif [ -e "$home/asks/beta" ]; then
    tag=$(fetch -m 60 "$LIST" | sed -n 's/.*"tag_name": *"\(v[0-9]\{1,9\}\)".*/\1/p' | head -n 1)
    [ -n "$tag" ] || return 1
    base=$RELEASES/download/$tag
  else base=$RELEASES/latest/download; fi
  fetch -m 60 -o "$work/release.txt" "$base/release.txt" && fetch -m 60 -o "$work/release.txt.sig" "$base/release.txt.sig" || return 1
  ssh-keygen -Y verify -f "$home/release.pub" -I pitchin -n pitchin-release -s "$work/release.txt.sig" < "$work/release.txt" >/dev/null 2>&1 || return 2
  number=$(sed -n 's/^version=\([1-9][0-9]\{0,8\}\)$/\1/p' "$work/release.txt")
  sum=$(sed -n 's/^sha256=\([0-9a-f]\{64\}\)$/\1/p' "$work/release.txt")
  released=$(sed -n 's/^released=\([0-9-]\{10\}\)$/\1/p' "$work/release.txt")
  [ -n "$number" ] && [ -n "$sum" ] && [ -n "$released" ] || return 2
}

# --- installing
install_version() { # uses what look found
  old=$(version); new=$number; dir=$home/versions/$new
  [ "$(df -Pk "$home" | awk 'NR==2 {print $4}')" -gt 1500000 ] || { say "Not enough free space."; status full; return 1; }
  say "Downloading version $new"
  fetch -o "$work/app.tar.gz" "$base/pitchin-arm64.tar.gz" || { status offline; return 1; }
  [ "$(openssl dgst -sha256 -r "$work/app.tar.gz" | cut -c1-64)" = "$sum" ] || { say "The download does not match its signature."; status refused; return 1; }
  loaded=$(docker load -i "$work/app.tar.gz" | sed -n 's/^Loaded image: //p' | head -n 1)
  [ -n "$loaded" ] || { status failed; return 1; }
  docker tag "$loaded" "pitchin:$new"; rm -f "$work/app.tar.gz"
  # The scripts and settings of a version travel inside it, so they are covered by the same signature.
  rm -rf "$dir"; mkdir -p "$dir"
  box=$(docker create "pitchin:$new"); docker cp "$box:/app/device/." "$dir" >/dev/null; docker rm "$box" >/dev/null
  put "$dir/released" "$released"

  dump=none
  if [ "$old" != 0 ]; then
    say "Pausing Pitch In and backing up"
    dc "$old" stop app worker >/dev/null 2>&1
    dump=$(backup update) || { say "The backup failed, so nothing was changed."; start "$old"; status failed; return 1; }
  fi
  put "$home/updating" "$old $new $dump"
  say "Starting version $new"
  if start "$new"; then
    put "$home/version" "$new"; put "$home/updated" "$(now)"; rm -f "$home/updating" "$home/bad"
    [ "$old" = 0 ] || put "$home/previous" "$old"
    tidy; services; status updated; say "Version $new is running."
  else
    say "Version $new did not start."; dc "$new" logs --tail=30 app worker 2>&1 | tail -n 30 || true
    undo; return 1
  fi
}
start() { dc "$1" up -d --no-build --wait --wait-timeout 420 >/dev/null 2>&1; }

undo() { # back to the version and the data from before
  read -r old new dump < "$home/updating"
  put "$home/bad" "$new"
  dc "$new" stop app worker >/dev/null 2>&1 || true
  if [ "$old" = 0 ]; then rm -f "$home/updating"; status failed; return; fi
  say "Going back to version $old"
  dc "$old" up -d --no-build --wait --wait-timeout 420 postgres >/dev/null 2>&1
  t=$(date +%Y%m%d%H%M%S); sql "create database incoming_$t"
  pg sh -c "pg_restore -x -O -U pitchin -d incoming_$t --exit-on-error; r=\$?; cat >/dev/null; exit \$r" < "$dump"
  sql "alter database pitchin rename to undone_$t; alter database incoming_$t rename to pitchin" # both or neither
  start "$old"; rm -f "$home/updating"; status undone; say "Version $old is running again, with the data from before."
}
finish() { # an update that was cut short, for example by a power cut
  [ -f "$home/updating" ] || return 0
  read -r old new dump < "$home/updating"
  if [ "$(version)" = "$new" ]; then rm -f "$home/updating"; else say "An update was cut short."; undo; fi
}
tidy() { # keeps this version and the one before it
  for d in "$home"/versions/*; do
    n=${d##*/}; case $n in "$(version)" | "$(get "$home/previous" 0)") continue ;; esac
    rm -rf "$d"; docker image rm "pitchin:$n" >/dev/null 2>&1 || true
  done
  sql "select datname from pg_database where datname ~ '^(undone|incoming)_[0-9]+$'" | while read -r name; do sql "drop database $name"; done
}
services() { # the timers and the Wi-Fi helper can change with a version too
  [ -d /run/systemd/system ] && [ "$home" = /opt/pitchin ] || return 0
  d=$home/versions/$(version)
  cp "$d"/units/* /etc/systemd/system/; cp "$d/wifi.py" "$home/wifi"; [ ! -f "$d/release.pub" ] || cp "$d/release.pub" "$home/release.pub"
  systemctl daemon-reload
}

update() { # asked or nightly
  why=$1; r=0; look || r=$?
  case $r in 1) say "Could not reach the releases."; status offline; return 0 ;; 2) say "This release was not signed by us."; status refused; return 1 ;; esac
  put "$home/newest" "$number"; put "$home/checked" "$(now)"
  if [ "$number" -le "$(version)" ]; then say "Up to date."; status current; return 0; fi
  if [ "$why" = nightly ] && [ -e "$home/asks/off" ]; then status waiting; return 0; fi
  # One that did not work here is not tried every night, only when someone asks.
  if [ "$why" = nightly ] && [ "$(get "$home/bad" 0)" = "$number" ]; then status undone; return 0; fi
  status working; install_version
}

mkdir -p "$home/state" "$home/asks" "$home/versions"
if command -v flock >/dev/null 2>&1; then exec 9> "$home/lock"; flock 9; fi # one at a time
case "${1:-}" in
  start) finish; [ "$(version)" = 0 ] || start "$(version)" || { say "Pitch In did not start."; exit 1; } ;;
  nightly) finish; [ "$(version)" = 0 ] || backup night >/dev/null || say "Tonight's backup failed."; update nightly ;;
  asked) rm -rf "$home/asks/now"; finish; update asked ;;
  from)
    dir=$(cd "${2:?Name the folder with the release}" && pwd); finish
    look "$dir" || { echo "No release signed by us in $dir."; exit 1; }
    [ "$number" -gt "$(version)" ] || { echo "Version $(version) is already installed."; exit 0; }
    put "$home/newest" "$number"; install_version ;;
  stop) [ "$(version)" = 0 ] || dc "$(version)" stop app worker >/dev/null 2>&1 ;;
  backup) backup manual ;;
  status) cat "$home/state/status.json" ;;
  *) echo "Use start, stop, nightly, asked, from DIR, backup or status."; exit 1 ;;
esac
