#!/bin/sh
# Turns a new Raspberry Pi into a Pitch In device. Runs on the Pi; make device sends it there. Safe to run again.
#   sudo NAME=pitchin COUNTRY=US ZONE=America/Chicago sh setup.sh <folder with a release>
set -eu
here=$(cd "$(dirname "$0")" && pwd); from=$(cd "${1:?Name the folder with the release}" && pwd)
home=/opt/pitchin; NAME=${NAME:-pitchin}; COUNTRY=${COUNTRY:-US}
[ "$(id -u)" = 0 ] || { echo "Run this with sudo."; exit 1; }
[ "$(uname -m)" = aarch64 ] || { echo "This needs the 64-bit Raspberry Pi OS."; exit 1; }
case $NAME in '' | -* | *[!a-z0-9-]*) echo "The name can have small letters, numbers and dashes."; exit 1 ;; esac

echo "1/5 Installing what it needs. This can take a few minutes..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
docker compose version >/dev/null 2>&1 || apt-get install -yqq docker.io docker-cli docker-compose >/dev/null
apt-get install -yqq network-manager dnsmasq-base avahi-daemon unattended-upgrades python3 curl openssl openssh-client >/dev/null
docker compose version >/dev/null 2>&1 || { echo "This Raspberry Pi OS is too old. Use the newest one."; exit 1; }

systemctl enable -q --now docker NetworkManager avahi-daemon

echo "2/5 Turning on security updates for the Pi itself..."
printf '%s\n' 'APT::Periodic::Update-Package-Lists "1";' 'APT::Periodic::Unattended-Upgrade "1";' > /etc/apt/apt.conf.d/20auto-upgrades
cat > /etc/apt/apt.conf.d/52pitchin <<'CONF'
Unattended-Upgrade::Origins-Pattern { "origin=Raspberry Pi Foundation,codename=${distro_codename}"; };
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "05:00";
CONF

echo "3/5 Naming it $NAME..."
hostnamectl set-hostname "$NAME"
if grep -q '^127\.0\.1\.1' /etc/hosts; then sed -i "s/^127\.0\.1\.1.*/127.0.1.1\t$NAME/" /etc/hosts; else printf '127.0.1.1\t%s\n' "$NAME" >> /etc/hosts; fi
[ -z "${ZONE:-}" ] || timedatectl set-timezone "$ZONE" # so night is night at home
! command -v raspi-config >/dev/null || raspi-config nonint do_wifi_country "$COUNTRY" || true # Wi-Fi stays off until it knows the country
# While the setup Wi-Fi is open, every address leads to the setup page.
mkdir -p /etc/NetworkManager/dnsmasq-shared.d
echo 'address=/#/10.42.0.1' > /etc/NetworkManager/dnsmasq-shared.d/pitchin.conf

echo "4/5 Installing Pitch In..."
mkdir -p "$home/state" "$home/asks" "$home/versions" "$home/backups"
chown 1000:1000 "$home/asks"; chmod 700 "$home/asks" "$home/backups"
cp "$here/release.pub" "$home/release.pub"
# Made here, on this device, so no two devices share a password.
[ -f "$home/simple.env" ] || { pw=$(openssl rand -hex 24); (umask 077; printf '%s\n' "POSTGRES_PASSWORD=$pw" \
  "DATABASE_URL=postgres://pitchin:$pw@postgres:5432/pitchin" LISTEN=0.0.0.0 WEB_PORT=80 > "$home/simple.env"); }
[ -f "$home/wifi-password" ] || (umask 077; LC_ALL=C tr -dc 'a-hjkmnp-z2-9' < /dev/urandom | head -c 10 > "$home/wifi-password")
printf '%s\n' '#!/bin/sh' "exec sh $home/versions/\$(cat $home/version)/update.sh \"\$@\"" > "$home/run"; chmod +x "$home/run"
sh "$here/update.sh" from "$from"

echo "5/5 Starting it with the Pi from now on..."
systemctl enable -q --now pitchin.service pitchin-nightly.timer pitchin-asked.path pitchin-wifi.service
echo
echo "Done. On the same network, open http://$NAME.local. The first person to sign up is the admin."
echo "For a label on the device:   Wi-Fi: Pitch In Setup   Password: $(cat "$home/wifi-password")"
