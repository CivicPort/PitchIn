#!/bin/sh
# Sets up a new Raspberry Pi from this computer: make device PI=name@raspberrypi.local
# NAME=pitchin, COUNTRY=US and ZONE=America/Chicago can be changed too, and N picks a version other than the newest one built here.
set -eu
cd "$(dirname "$0")/../.."
[ -n "${PI:-}" ] || { echo "Say which Pi, for example: make device PI=evan@raspberrypi.local"; exit 1; }
case $PI in -*) exit 1 ;; esac
N=${N:-$(ls releases 2>/dev/null | grep -E '^[0-9]+$' | sort -n | tail -n 1)}
[ -n "$N" ] && [ -f "releases/$N/release.txt.sig" ] || { echo "Build a version first: make release"; exit 1; }
case "${NAME:-pitchin}${COUNTRY:-US}" in *[!A-Za-z0-9-]*) echo "NAME and COUNTRY can only have letters, numbers and dashes."; exit 1 ;; esac
ZONE=${ZONE:-$(readlink /etc/localtime | sed 's#.*zoneinfo/##')}
case $ZONE in *[!A-Za-z0-9/_+-]*) echo "ZONE looks like America/Chicago."; exit 1 ;; esac
echo "Sending version $N to $PI..."
COPYFILE_DISABLE=1 tar --no-xattrs -cf - deploy/device "releases/$N" | ssh "$PI" 'rm -rf pitchin-setup && mkdir pitchin-setup && tar xf - -C pitchin-setup'
ssh -t "$PI" "cd pitchin-setup && sudo NAME=${NAME:-pitchin} COUNTRY=${COUNTRY:-US} ZONE=$ZONE sh deploy/device/setup.sh releases/$N && cd && rm -rf pitchin-setup"
