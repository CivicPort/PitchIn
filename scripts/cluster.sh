#!/bin/sh
# Runs BetLocal in a local kind cluster. Only ever talks to the kind-betlocal cluster.
set -eu
cd "$(dirname "$0")/.."
ns=${NS:-betlocal}
k() { kubectl --context kind-betlocal -n "$ns" "$@"; }
h() { helm --kube-context kind-betlocal -n "$ns" "$@"; }
have_cluster() { kind get clusters 2>/dev/null | grep -qx betlocal; }
yes_or_stop() { printf '%s Type "%s" to go on: ' "$1" "$2"; read -r a; [ "$a" = "$2" ] || { echo "Stopped. Nothing was changed."; exit 1; }; }

build() {
  DOCKER_CLI_HINTS=false docker build -q -t betlocal:build . >/dev/null 2>&1 || { docker build -t betlocal:build .; exit 1; }
  tag=betlocal:$(docker image inspect -f '{{.Id}}' betlocal:build | cut -d: -f2 | cut -c1-12)
  docker tag betlocal:build "$tag"
  kind load docker-image "$tag" --name betlocal >/dev/null 2>&1
}
install() { # extra arguments go to helm
  kubectl --context kind-betlocal create namespace "$ns" --dry-run=client -o yaml | kubectl --context kind-betlocal apply -f - >/dev/null
  if ! k get secret betlocal >/dev/null 2>&1; then # made once, never written to disk
    pw=$(openssl rand -hex 24)
    k create secret generic betlocal --from-literal=POSTGRES_PASSWORD="$pw" --from-literal=SETUP_CODE="${SETUP_CODE:-$(openssl rand -hex 12)}" \
      --from-literal=DATABASE_URL="postgres://betlocal:$pw@postgres:5432/betlocal" >/dev/null
  fi
  h upgrade --install betlocal chart --set image="$tag" --wait --timeout 4m "$@" >/dev/null
}
backup() { # uses its own variable name: sh has no local scope, and restore relies on $f
  mkdir -p backups; base=backups/betlocal-$(date +%Y%m%d-%H%M%S); saved=$base; n=1
  while [ -e "$saved.dump" ]; do n=$((n + 1)); saved=$base-$n; done
  (umask 077; k exec postgres-0 -- pg_dump -U betlocal -Fc betlocal > "$saved.part")
  # Check that every row can be read. Reading to the end matters: kubectl hangs if the far side stops early.
  k exec -i postgres-0 -- sh -c 'pg_restore -f /dev/null; r=$?; cat >/dev/null; exit $r' < "$saved.part"
  mv "$saved.part" "$saved.dump"; echo "Saved $saved.dump"
}

case "${1:-}" in
  up)
    have_cluster || kind create cluster --config kind.yaml --wait 120s
    build; install
    echo "BetLocal is running at http://localhost:8090"
    echo "First time? Get your admin invite code with: make admin-code" ;;
  down) h uninstall betlocal --wait; echo "Stopped. Your data is still in the cluster. Start again with: make up" ;;
  status) k get pods,svc,pvc ;;
  logs) k logs -l 'app in (app,worker)' --all-containers --tail=100 --prefix ;;
  admin-code) k get secret betlocal -o jsonpath='{.data.SETUP_CODE}' | base64 -d; echo ;;
  backup) backup ;;
  restore)
    f=${2:?Name the backup file, for example: make restore FILE=backups/x.dump}; [ -f "$f" ] || { echo "No such file: $f"; exit 1; }
    yes_or_stop "This replaces everything in BetLocal with $f. The current data is backed up first." restore
    backup
    apps=$(k get deploy app -o jsonpath='{.spec.replicas}'); workers=$(k get deploy worker -o jsonpath='{.spec.replicas}')
    # Load into a new database first, so a bad file cannot damage the current one.
    k exec postgres-0 -- dropdb -U betlocal --if-exists incoming
    k exec postgres-0 -- createdb -U betlocal incoming
    k exec -i postgres-0 -- sh -c 'pg_restore -U betlocal -d incoming --exit-on-error; r=$?; cat >/dev/null; exit $r' < "$f"
    k scale deploy app worker --replicas=0 >/dev/null; k wait --for=delete pod -l database=yes --timeout=90s >/dev/null
    k exec postgres-0 -- psql -q -U betlocal -d postgres -v ON_ERROR_STOP=1 -c 'drop database betlocal with (force)' -c 'alter database incoming rename to betlocal'
    k scale deploy app --replicas="$apps" >/dev/null; k scale deploy worker --replicas="$workers" >/dev/null
    k rollout status deploy app --timeout=120s >/dev/null; echo "Restored $f" ;;
  destroy)
    yes_or_stop "This deletes the cluster and all BetLocal data. A backup is made first." delete
    backup; kind delete cluster --name betlocal ;;
  test-up) # a separate, temporary copy with short waits, for scripts/e2e.ts and scripts/load.ts
    if [ "$(kubectl --context kind-betlocal get namespace betlocal-test -o jsonpath='{.status.phase}' 2>/dev/null)" = Terminating ]; then
      kubectl --context kind-betlocal wait --for=delete namespace/betlocal-test --timeout=60s >/dev/null 2>&1 || true
    fi
    build; install --set nodePort=30081 --set-string env.CHALLENGE_SECONDS=2 --set-string env.APPROVE_FROM_USD=60 --set-string env.MAX_DAILY_USD=1000000 --set-string env.MAX_AT_STAKE_USD=100000 ;;
  test-down) [ "$ns" = betlocal-test ] || { echo "Refusing: test-down only removes betlocal-test."; exit 1; }
    kubectl --context kind-betlocal delete namespace betlocal-test --wait=false ;;
  *) echo "Use make up, down, status, logs, admin-code, backup, restore, destroy, test or e2e."; exit 1 ;;
esac
