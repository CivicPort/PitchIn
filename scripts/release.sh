#!/bin/sh
# Makes versions for devices such as a Raspberry Pi. See docs/DEVICE.md.
#   make release-key       once: the key that proves a release is from you. It stays on this computer
#   make release           build and sign the next version in releases/. Nothing leaves this computer
#   make release-beta N=5  put version 5 on GitHub, for devices that asked for early versions
#   make release-main N=5  let every device have version 5
set -eu
cd "$(dirname "$0")/.."
KEY=${RELEASE_KEY:-$HOME/.ssh/pitchin-release}; OUT=${RELEASES_DIR:-releases}; REPO=${RELEASE_REPO:-CivicPort/betlocal}
need() { [ -n "${N:-}" ] && [ -f "$OUT/$N/release.txt.sig" ] || { echo "Say which version, for example: N=5. Built here: $(ls "$OUT" 2>/dev/null | sort -n | tr '\n' ' ')"; exit 1; }; }
case "${1:-}" in
  key)
    [ ! -e "$KEY" ] || { echo "You already have a key: $KEY"; exit 1; }
    echo "Choose a passphrase you will remember. Without this key and its passphrase, devices cannot be updated any more."
    ssh-keygen -t ed25519 -f "$KEY" -C pitchin-release
    printf 'pitchin namespaces="pitchin-release" %s\n' "$(cut -d' ' -f1,2 "$KEY.pub")" > deploy/device/release.pub
    echo "Made $KEY. Keep a copy of that file somewhere safe, such as your password manager." ;;
  build)
    [ -f "$KEY" ] && [ -f "${RELEASE_PUB:-deploy/device/release.pub}" ] || { echo "Make your key first: make release-key"; exit 1; }
    mkdir -p "$OUT"
    last=$({ ls "$OUT"; [ -n "${OFFLINE:-}" ] || gh release list -R "$REPO" -L 100 --json tagName -q '.[].tagName' | sed 's/^v//'; } | grep -E '^[0-9]+$' | sort -n | tail -n 1)
    N=${N:-$((${last:-0} + 1))}; dir=$OUT/$N
    [ ! -e "$dir" ] || { echo "Version $N was already built."; exit 1; }
    echo "Building version $N for the Pi..."
    docker build -q --platform linux/arm64 -t "pitchin:$N" . >/dev/null
    mkdir -p "$dir.part"
    docker save "pitchin:$N" | gzip > "$dir.part/pitchin-arm64.tar.gz"
    printf 'version=%s\nreleased=%s\nsha256=%s\n' "$N" "$(date +%F)" "$(openssl dgst -sha256 -r "$dir.part/pitchin-arm64.tar.gz" | cut -c1-64)" > "$dir.part/release.txt"
    ssh-keygen -q -Y sign -f "$KEY" -n pitchin-release "$dir.part/release.txt"
    mv "$dir.part" "$dir"; echo "Built $dir ($(du -h "$dir/pitchin-arm64.tar.gz" | cut -f1 | tr -d ' ')). Next: make release-beta N=$N" ;;
  beta)
    need
    gh release create "v$N" -R "$REPO" --prerelease --title "Version $N" --notes "${NOTES:-Pitch In version $N}" \
      "$OUT/$N/release.txt" "$OUT/$N/release.txt.sig" "$OUT/$N/pitchin-arm64.tar.gz"
    echo "Devices with early versions on get it tonight. When you are happy with it: make release-main N=$N" ;;
  main)
    [ -n "${N:-}" ] || { echo "Say which version, for example: N=5"; exit 1; }
    gh release edit "v$N" -R "$REPO" --prerelease=false --latest; echo "Every device gets version $N tonight." ;;
  *) echo "Use make release-key, release, release-beta or release-main."; exit 1 ;;
esac
