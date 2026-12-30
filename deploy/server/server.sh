#!/bin/sh
# Runs Pitch In for many families on one server that anyone can open, such as a DigitalOcean Droplet. See docs/HOSTING.md.
# First time: SITE=pitchin.example.com sh deploy/server/server.sh up
set -eu
cd "$(dirname "$0")/../.."
export ENV_FILE="${ENV_FILE:-server.env}" PROJECT="${PROJECT:-pitchin-server}"
export COMPOSE_FILE=compose.yaml:deploy/server/compose.yaml
CADDYFILE=$(cksum < deploy/server/Caddyfile); export CADDYFILE
if docker compose version >/dev/null 2>&1; then dc() { docker compose --env-file "$ENV_FILE" "$@"; }; else dc() { docker-compose --env-file "$ENV_FILE" "$@"; }; fi
setting() { sed -n "s/^$1=//p" "$ENV_FILE"; }

make_env() { # made once, and only you can read it
  [ -f "$ENV_FILE" ] && return
  printf '%s' "${SITE:-}" | grep -Eqx '[a-z0-9]([a-z0-9.-]*[a-z0-9])?' || { echo "Say which address people will open: SITE=pitchin.example.com sh deploy/server/server.sh up"; exit 1; }
  if docker volume inspect "${PROJECT}_data" >/dev/null 2>&1; then echo "There is Pitch In data here, but $ENV_FILE is missing. Put that file back first."; exit 1; fi
  pw=$(openssl rand -hex 24)
  (umask 077; printf '%s\n' "POSTGRES_PASSWORD=$pw" "DATABASE_URL=postgres://pitchin:$pw@postgres:5432/pitchin" \
    "LISTEN=127.0.0.1" "WEB_PORT=${WEB_PORT:-8090}" "SITE=$SITE" "HTTP_PORT=${HTTP_PORT:-80}" "HTTPS_PORT=${HTTPS_PORT:-443}" \
    "FAMILIES=many" "SECURE_COOKIES=true" "PROXIES=1" > "$ENV_FILE")
}
case "${1:-}" in
  up)
    make_env; unset SITE ALSO LISTEN WEB_PORT HTTP_PORT HTTPS_PORT || true # the file decides, not leftovers in the shell
    dc up -d --build --wait --wait-timeout 300
    echo "Pitch In is running at https://$(setting SITE)"
    [ -f backup.env ] || echo "Backups stay on this server only. Fill in backup.env to keep copies somewhere else."
    [ -f mail.env ] || echo "Email is off. Fill in mail.env so parents can reset a password." ;;
  super-admin) dc exec -T worker node src/platform.ts admin "${2:?Choose a name: super-admin alex}" ;;
  backups) dc exec -T backups backup list ;;
  backup-now) dc exec -T backups backup now ;;
  fetch)
    f=${2:?Name one from: sh deploy/server/server.sh backups}; mkdir -p backups
    (umask 077; dc exec -T backups backup get "$f" > "backups/$f.part"); mv "backups/$f.part" "backups/$f"; echo "Saved backups/$f" ;;
  restore) exec sh scripts/simple.sh restore "${2:?Name the backup file, for example: restore backups/x.dump}" ;;
  down | status | logs) exec sh scripts/simple.sh "$1" ;;
  *) echo "Use up, down, status, logs, super-admin <name>, backups, backup-now, fetch <name> or restore <file>."; exit 1 ;;
esac
