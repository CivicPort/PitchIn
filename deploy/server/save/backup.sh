#!/bin/sh
# Saves the database every day: 7 copies on this server and, when backup.env is filled in, 30 days of them somewhere else.
set -eu
umask 077
away="away:${BUCKET:-}/pitchin"
export RCLONE_CONFIG=/tmp/none RCLONE_CONFIG_AWAY_TYPE=s3 RCLONE_CONFIG_AWAY_PROVIDER=Other \
  RCLONE_CONFIG_AWAY_NO_CHECK_BUCKET=true RCLONE_CONFIG_AWAY_ENDPOINT="${S3_ENDPOINT:-}" \
  RCLONE_CONFIG_AWAY_REGION="${S3_REGION:-us-east-1}" RCLONE_CONFIG_AWAY_ACCESS_KEY_ID="${S3_ACCESS_KEY_ID:-}" \
  RCLONE_CONFIG_AWAY_SECRET_ACCESS_KEY="${S3_SECRET_ACCESS_KEY:-}"
quiet() { rclone --log-level ERROR "$@"; }
save() {
  rm -f /kept/*.part
  name=pitchin-$(date -u +%Y%m%d-%H%M%S).dump
  pg_dump -Fc > "/kept/$name.part" || return 1
  pg_restore -f /dev/null "/kept/$name.part" || return 1 # check that every row can be read
  mv "/kept/$name.part" "/kept/$name"
  ls -1 /kept/*.dump | sort -r | tail -n +8 | xargs -r rm -f
  if [ -n "${BUCKET:-}" ]; then
    quiet copyto "/kept/$name" "$away/$name" || return 1
    quiet delete --min-age "${KEEP_DAYS:-30}d" --include 'pitchin-*.dump' "$away" || return 1 # only after a new one is there
    echo "Saved $name here and in $BUCKET"
  else echo "Saved $name on this server only. Fill in backup.env to keep copies somewhere else."; fi
  touch /kept/last
}
age() { [ -e /kept/last ] && echo $(($(date +%s) - $(stat -c %Y /kept/last))) || echo 999999; }
case "${1:-}" in
  daily)
    trap 'exit 0' TERM INT
    while :; do
      if [ "$(age)" -ge 86000 ]; then save || echo "The backup failed. Trying again in 15 minutes."; fi
      sleep 900 & wait $!
    done ;;
  now) save ;;
  healthy) [ "$(age)" -lt 100000 ] ;; # a little over a day
  list) if [ -n "${BUCKET:-}" ]; then quiet lsf "$away"; else ls -1 /kept | grep 'dump$'; fi ;;
  get)
    case "${2:-}" in pitchin-*[!0-9a-z.-]* | '') echo "Name one from the list." >&2; exit 1 ;; pitchin-*.dump) ;; *) echo "Name one from the list." >&2; exit 1 ;; esac
    if [ -n "${BUCKET:-}" ]; then quiet cat "$away/$2"; else cat "/kept/$2"; fi ;;
  *) echo "Use daily, now, healthy, list or get <name>." >&2; exit 1 ;;
esac
