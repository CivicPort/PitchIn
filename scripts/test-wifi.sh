#!/bin/sh
# The Wi-Fi setup page of a device, with a pretend nmcli: first a wrong password, then the right one.
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d); mkdir "$tmp/bin"; trap 'kill $job 2>/dev/null || true; rm -rf "$tmp"' EXIT
cat > "$tmp/bin/nmcli" <<'N'
#!/bin/sh
echo "$*" >> "$T/calls"
case "$*" in
  "-t -f TYPE,STATE,CONNECTION device") if [ -e "$T/on" ]; then echo 'wifi:connected:Home'; else echo 'wifi:disconnected:'; fi; echo 'ethernet:unavailable:' ;;
  "-t -f TYPE device") echo wifi ;;
  *"wifi list"*) printf '%s\n' 'Neighbors:40' 'Smith\: <b>Home</b>:90' 'Smith\: <b>Home</b>:50' ':70' 'Pitch In Setup:99' ;;
  *"wifi connect"*) case "$*" in *"connect Smith: <b>Home</b> password right-one "*) touch "$T/on" ;; *) exit 4 ;; esac ;;
esac
N
echo "#!/bin/sh
echo \"run \$1\" >> $tmp/calls" > "$tmp/run"; echo test-only-wifi > "$tmp/wifi-password"; chmod +x "$tmp/bin/nmcli"
export T="$tmp" PITCHIN_HOME="$tmp" WIFI_PORT=18098 NEW_WAIT=0 PYTHONDONTWRITEBYTECODE=1
PATH="$tmp/bin:$PATH" python3 deploy/device/wifi.py > "$tmp/log" 2>&1 & job=$!
at=http://127.0.0.1:18098
fail() { echo "FAILED: $*"; cat "$tmp/log" "$tmp/calls"; exit 1; }
page() { curl -fsS --retry 20 --retry-connrefused --retry-delay 1 "$@"; }
page "$at/" > "$tmp/page"
grep -q '<option>Smith: &lt;b&gt;Home&lt;/b&gt;</option><option>Neighbors</option>' "$tmp/page" || fail "the list of networks"
[ "$(curl -s -o /dev/null -w '%{redirect_url}' -H 'host: captive.apple.com' "$at/hotspot-detect.html")" = http://10.42.0.1/ ] || fail "phones are not sent to the page"
page -d 'ssid=Neighbors&password=short' "$at/join" | grep -q 'at least 8' || fail "a short password"
page --data-urlencode 'ssid=Smith: <b>Home</b>' -d 'password=wrong-one' "$at/join" | grep -q 'Connecting to Smith: &lt;b&gt;' || fail "joining"
sleep 4; page "$at/" | grep -q 'Could not connect to Smith' || fail "a wrong password is not explained"
page --data-urlencode 'ssid=Smith: <b>Home</b>' -d 'password=right-one' "$at/join" >/dev/null
n=0; until grep -q '^run start' "$tmp/calls"; do n=$((n + 1)); [ $n -lt 20 ] || fail "Pitch In did not start again"; sleep 0.5; done
grep -q 'connection.id Wi-Fi Smith' "$tmp/calls" && [ "$(grep -c '^run stop' "$tmp/calls")" = 1 ] || fail "the steps"
grep -q 'right-one\|wrong-one' "$tmp/log" && fail "a password is in the log"
echo "ok   the Wi-Fi page lists networks, explains a wrong password and connects"
