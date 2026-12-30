#!/bin/sh
# Runs Pitch In in a local kind cluster. Only ever talks to the kind-pitchin cluster.
set -eu
cd "$(dirname "$0")/.."
ns=${NS:-pitchin}
k() { kubectl --context kind-pitchin -n "$ns" "$@"; }
h() { helm --kube-context kind-pitchin -n "$ns" "$@"; }
have_cluster() { kind get clusters 2>/dev/null | grep -qx pitchin; }
yes_or_stop() { printf '%s Type "%s" to go on: ' "$1" "$2"; read -r a; [ "$a" = "$2" ] || { echo "Stopped. Nothing was changed."; exit 1; }; }

build() {
  DOCKER_CLI_HINTS=false docker build -q -t pitchin:build . >/dev/null 2>&1 || { docker build -t pitchin:build .; exit 1; }
  tag=pitchin:$(docker image inspect -f '{{.Id}}' pitchin:build | cut -d: -f2 | cut -c1-12)
  docker tag pitchin:build "$tag"
  kind load docker-image "$tag" --name pitchin >/dev/null 2>&1
}
install() { # extra arguments go to helm
  kubectl --context kind-pitchin create namespace "$ns" --dry-run=client -o yaml | kubectl --context kind-pitchin apply -f - >/dev/null
  if ! k get secret pitchin >/dev/null 2>&1; then # made once, never written to disk
    pw=$(openssl rand -hex 24)
    k create secret generic pitchin --from-literal=POSTGRES_PASSWORD="$pw" \
      --from-literal=DATABASE_URL="postgres://pitchin:$pw@postgres:5432/pitchin" >/dev/null
  fi
  if [ "$ns" = pitchin ] && [ -f mail.env ]; then # never the test copy, so a test cannot email anyone
    k create secret generic pitchin-mail --from-env-file=mail.env --dry-run=client -o yaml | k apply -f - >/dev/null
  fi
  mail=$(k get secret pitchin-mail --ignore-not-found -o jsonpath='{.metadata.resourceVersion}')
  h upgrade --install pitchin chart --set image="$tag" --set-string mail="$mail" --wait --timeout 4m "$@" >/dev/null
}
backup() { # uses its own variable name: sh has no local scope, and restore relies on $f
  mkdir -p backups; base=backups/pitchin-$(date +%Y%m%d-%H%M%S); saved=$base; n=1
  while [ -e "$saved.dump" ]; do n=$((n + 1)); saved=$base-$n; done
  (umask 077; k exec postgres-0 -- pg_dump -U pitchin -Fc pitchin > "$saved.part")
  # Check that every row can be read. Reading to the end matters: kubectl hangs if the far side stops early.
  k exec -i postgres-0 -- sh -c 'pg_restore -f /dev/null; r=$?; cat >/dev/null; exit $r' < "$saved.part"
  mv "$saved.part" "$saved.dump"; echo "Saved $saved.dump"
}

# Lets phones on the same Wi-Fi open the web page. A small forwarder listens on this Mac's Wi-Fi address only, not on
# a VPN, and passes connections to the app and nowhere else. The cluster and its data are not touched.
wifi=pitchin-wifi
wifi_on() {
  # Wi-Fi first, so a VPN or other link is never picked by accident.
  dev=$(networksetup -listallhardwareports | awk '/Hardware Port: Wi-Fi/ {getline; print $2}'); ip=$(ipconfig getifaddr "$dev" 2>/dev/null || true)
  case "$ip" in 10.*|192.168.*|172.1[6-9].*|172.2[0-9].*|172.3[01].*) ;; *) echo "This Mac is not on a home Wi-Fi network right now. Nothing was opened."; exit 1 ;; esac
  if curl -fs -m 5 http://localhost:8090/api/name | grep -q '"setup":true'; then echo "Open http://localhost:8090 and create your account first, because the first person to sign up is the admin. Nothing was opened."; exit 1; fi
  docker rm -f "$wifi" >/dev/null 2>&1 || true
  docker run -d --name "$wifi" --network kind --restart unless-stopped --read-only --cap-drop ALL --user node --memory 128m -p "$ip:8091:8091" node:26-alpine node -e '
    require("net").createServer({ allowHalfOpen: true }, a => { const b = require("net").connect({ port: 30080, host: "pitchin-control-plane", allowHalfOpen: true })
      a.pipe(b); b.pipe(a); a.on("error", () => b.destroy()); b.on("error", () => a.destroy()); a.on("close", () => b.destroy()); b.on("close", () => a.destroy()) }).listen(8091)' >/dev/null || { docker rm -f "$wifi" >/dev/null 2>&1; echo "Could not open port 8091. Nothing was opened."; exit 1; }
  n=0; until curl -fs -m 3 -o /dev/null "http://$ip:8091/readyz"; do n=$((n + 1)); [ $n -lt 15 ] || { docker rm -f "$wifi" >/dev/null; echo "Pitch In did not answer on Wi-Fi, so it was closed again."; exit 1; }; sleep 1; done
  echo "Phones on this Wi-Fi can open: http://$ip:8091"
  echo "This may work too: http://$(scutil --get LocalHostName).local:8091"
}

case "${1:-}" in
  wifi-on) wifi_on ;;
  wifi-off) docker rm -f "$wifi" >/dev/null 2>&1 || true; echo "Pitch In now opens on this Mac only." ;;
  up)
    have_cluster || kind create cluster --config kind.yaml --wait 120s
    # FAMILIES=many turns many families on, and it stays on for later runs. FAMILIES= turns it off.
    many=${FAMILIES-$(k get deploy app --ignore-not-found -o jsonpath='{.spec.template.spec.containers[0].env[?(@.name=="FAMILIES")].value}')}
    build; install --set-string env.FAMILIES="$many"
    echo "Pitch In is running at http://localhost:8090"
    echo "First time? Open it and create your account. The first person to sign up is the admin." ;;
  down) h uninstall pitchin --wait; echo "Stopped. Your data is still in the cluster. Start again with: make up" ;;
  status) k get pods,svc,pvc ;;
  logs) k logs -l 'app in (app,worker)' --all-containers --tail=100 --prefix ;;
  backup) backup ;;
  restore)
    f=${2:?Name the backup file, for example: make restore FILE=backups/x.dump}; [ -f "$f" ] || { echo "No such file: $f"; exit 1; }
    yes_or_stop "This replaces everything in Pitch In with $f. The current data is backed up first." restore
    backup
    apps=$(k get deploy app -o jsonpath='{.spec.replicas}'); workers=$(k get deploy worker -o jsonpath='{.spec.replicas}')
    # Load into a new database first, so a bad file cannot damage the current one.
    k exec postgres-0 -- dropdb -U pitchin --if-exists incoming
    k exec postgres-0 -- createdb -U pitchin incoming
    k exec -i postgres-0 -- sh -c 'pg_restore -x -O -U pitchin -d incoming --exit-on-error; r=$?; cat >/dev/null; exit $r' < "$f"
    k scale deploy app worker --replicas=0 >/dev/null; k wait --for=delete pod -l database=yes --timeout=90s >/dev/null
    k exec postgres-0 -- psql -q -U pitchin -d postgres -v ON_ERROR_STOP=1 -c 'drop database pitchin with (force)' -c 'alter database incoming rename to pitchin'
    k scale deploy app --replicas="$apps" >/dev/null; k scale deploy worker --replicas="$workers" >/dev/null
    k rollout status deploy app --timeout=120s >/dev/null; echo "Restored $f" ;;
  destroy)
    yes_or_stop "This deletes the cluster and all Pitch In data. A backup is made first." delete
    backup; docker rm -f "$wifi" >/dev/null 2>&1 || true; kind delete cluster --name pitchin ;;
  test-up) # a separate, temporary copy with short waits, for scripts/e2e.ts and scripts/load.ts
    if [ "$(kubectl --context kind-pitchin get namespace pitchin-test -o jsonpath='{.status.phase}' 2>/dev/null)" = Terminating ]; then
      kubectl --context kind-pitchin wait --for=delete namespace/pitchin-test --timeout=60s >/dev/null 2>&1 || true
    fi
    build; install --set nodePort=30081 --set-string env.CHALLENGE_SECONDS=2 --set-string env.APPROVE_FROM_USD=60 --set-string env.MAX_DAILY_USD=1000000 --set-string env.MAX_AT_STAKE_USD=100000 --set-string env.FAMILIES="${FAMILIES:-}" ;; # FAMILIES=many tests many families
  test-down) [ "$ns" = pitchin-test ] || { echo "Refusing: test-down only removes pitchin-test."; exit 1; }
    kubectl --context kind-pitchin delete namespace pitchin-test --wait=false ;;
  *) echo "Use make up, down, status, logs, backup, restore, wifi-on, wifi-off, destroy, test or e2e."; exit 1 ;;
esac
