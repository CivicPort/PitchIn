#!/bin/sh
# Sends the code on this computer to the server, updates the server, and checks that the site answers. Run it with: make deploy
# deploy.env says where the server is. See docs/HOSTING.md.
set -eu
cd "$(dirname "$0")/../.."
[ -f deploy.env ] || { echo "Copy deploy.env.example to deploy.env and fill it in first."; exit 1; }
. ./deploy.env
: "${SERVER:?Put SERVER=root@<address> in deploy.env}"
DIR=/opt/pitchin
list=$(mktemp)
trap 'rm -f "$list"' EXIT

on_server() { ssh ${KEY:+-i "$KEY" -o IdentitiesOnly=yes} -o ConnectTimeout=15 -o ServerAliveInterval=15 "$SERVER" "$@"; }

on_server "test -f $DIR/server.env" </dev/null || { echo "Could not find Pitch In at $SERVER. The first start is in docs/HOSTING.md."; exit 1; }

echo "Saving the data on the server first..."
on_server "cd $DIR && sh deploy/server/server.sh backup-now" </dev/null

# Everything git knows about or would add. Files git ignores, such as passwords and backups, are never sent.
git -c core.quotePath=false ls-files -co --exclude-standard | grep -v '^CAD/' | while read -r file; do
  [ ! -f "$file" ] || echo "$file"
done | sort > "$list"
echo "Sending $(wc -l < "$list" | tr -d ' ') files..."
COPYFILE_DISABLE=1 tar --no-xattrs -czf - -T "$list" | on_server "tar xzf - -C $DIR --no-same-owner"
# Files sent last time that are gone here are removed there too.
on_server "cd $DIR && cat > .sent.new && if [ -f .sent ]; then grep -vxFf .sent.new .sent | while read -r file; do rm -f -- \"\$file\"; done; fi; mv .sent.new .sent" < "$list"

echo "Updating. The site pauses for a few seconds..."
on_server "cd $DIR && sh deploy/server/server.sh up > /root/pitchin-up.log 2>&1 && tail -n 3 /root/pitchin-up.log || { tail -n 30 /root/pitchin-up.log; exit 1; }" </dev/null

site=$(on_server "sed -n 's/^SITE=//p' $DIR/server.env" </dev/null)
curl -fsS --retry 10 --retry-all-errors --retry-delay 3 -m 10 -o /dev/null "https://$site/readyz"
echo "Done. https://$site is up."
