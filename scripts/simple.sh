#!/bin/sh
# Runs Pitch In on one computer with Docker Compose, without Kubernetes. Backups work in both versions.
set -eu
cd "$(dirname "$0")/.."
export ENV_FILE="${ENV_FILE:-simple.env}" PROJECT="${PROJECT:-pitchin-simple}"
if docker compose version >/dev/null 2>&1; then dc() { docker compose --env-file "$ENV_FILE" "$@"; }; else dc() { docker-compose --env-file "$ENV_FILE" "$@"; }; fi
setting() { sed -n "s/^$1=//p" "$ENV_FILE"; }
need_env() { [ -f "$ENV_FILE" ] || { echo "The simple version has not been set up here. Start it with: make simple-up"; exit 1; }; }
db() { dc exec -T postgres "$@"; }

make_env() { # passwords are made once and kept in a file only you can read
  [ -f "$ENV_FILE" ] && return
  # Old data with new passwords would lock the app out, so stop instead of guessing.
  if docker volume inspect "${PROJECT}_data" >/dev/null 2>&1; then echo "There is Pitch In data here, but $ENV_FILE is missing. Put that file back first."; exit 1; fi
  pw=$(openssl rand -hex 24)
  (umask 077; printf '%s\n' "POSTGRES_PASSWORD=$pw" "DATABASE_URL=postgres://pitchin:$pw@postgres:5432/pitchin" \
    "LISTEN=127.0.0.1" "WEB_PORT=${WEB_PORT:-8090}" > "$ENV_FILE")
}
set_wifi() { # remembered for next time
  case "${WIFI:-}" in yes) listen=0.0.0.0 ;; no) listen=127.0.0.1 ;; *) return 0 ;; esac
  (umask 077; sed "s/^LISTEN=.*/LISTEN=$listen/" "$ENV_FILE" > "$ENV_FILE.new"); mv "$ENV_FILE.new" "$ENV_FILE"
}
backup() {
  mkdir -p backups; base=backups/simple-$(date +%Y%m%d-%H%M%S); saved=$base; n=1
  while [ -e "$saved.dump" ]; do n=$((n + 1)); saved=$base-$n; done
  (umask 077; db pg_dump -U pitchin -Fc pitchin > "$saved.part")
  db sh -c 'pg_restore -f /dev/null; r=$?; cat >/dev/null; exit $r' < "$saved.part" # check that every row can be read
  mv "$saved.part" "$saved.dump"; echo "Saved $saved.dump"
}

case "${1:-}" in
  up)
    make_env; set_wifi; unset LISTEN WEB_PORT || true # the file decides, not leftovers in the shell
    dc up -d --build --wait --wait-timeout 240
    echo "Pitch In is running at http://localhost:$(setting WEB_PORT)"
    if [ "$(setting LISTEN)" = 0.0.0.0 ]; then echo "Other devices on your network can open: http://$(hostname | cut -d. -f1).local:$(setting WEB_PORT)"
    else echo "Only this computer can open it. To let phones in: make simple-up WIFI=yes"; fi
    echo "First time? Open it now and create your account. The first person to sign up is the admin." ;;
  down) need_env; dc down; echo "Stopped. Your data is kept. Start again with: make simple-up" ;;
  status) need_env; dc ps ;;
  logs) need_env; dc logs --tail=100 ;;
  backup) need_env; backup ;;
  restore)
    need_env; f=${2:?Name the backup file, for example: make simple-restore FILE=backups/x.dump}; [ -f "$f" ] || { echo "No such file: $f"; exit 1; }
    printf 'This replaces everything in the simple version with %s. The current data is backed up first. Type "restore" to go on: ' "$f"
    read -r answer; [ "$answer" = restore ] || { echo "Stopped. Nothing was changed."; exit 1; }
    backup; t=$(date +%Y%m%d%H%M%S)
    # Load into a new database first, so a bad file cannot damage the current one. The old one is set aside, not deleted.
    db createdb -U pitchin "incoming_$t"
    db sh -c "pg_restore -x -O -U pitchin -d incoming_$t --exit-on-error; r=\$?; cat >/dev/null; exit \$r" < "$f"
    dc stop app worker
    db psql -q -U pitchin -d postgres -v ON_ERROR_STOP=1 -c "alter database pitchin rename to before_$t" -c "alter database incoming_$t rename to pitchin"
    dc up -d --wait --wait-timeout 120; echo "Restored $f. The earlier data is still in the database before_$t." ;;
  *) echo "Use make simple-up, simple-down, simple-status, simple-logs, simple-backup or simple-restore."; exit 1 ;;
esac
