# Pitch In on a Raspberry Pi

A device runs the simple version, keeps its own data at home, and updates itself. It needs a Raspberry Pi with a 64-bit
chip and 1 GB of memory or more (a Pi 3, 4 or 5), a good power supply and a memory card of 16 GB or more.

## Once: your release key

`make release-key` makes the key that proves a version is from you. It asks for a passphrase and stays on your computer.
Keep a copy of `~/.ssh/pitchin-release` in your password manager: without it, devices that are out there can never be
updated again. Anyone who has it and your GitHub account could update them.

## Setting up a device

1. In Raspberry Pi Imager choose **Raspberry Pi OS Lite (64-bit)**. In its settings, make a user, add your own SSH key,
   and fill in your Wi-Fi, or use a network cable. Give each device its own card. Do not copy a finished card: two
   devices would share their passwords.
2. Put the card in, turn the Pi on, and wait a few minutes.
3. On your Mac: `make release` if you have not built a version yet, then `make device PI=you@raspberrypi.local`.
4. It ends with the address, `http://pitchin.local`, and the password of its setup Wi-Fi. Put both on a label.
5. Before mailing it, make it forget your Wi-Fi: `sudo nmcli connection show`, then
   `sudo nmcli connection delete "<name>"`. Do not sign up on it: the first person to do that is the admin.

## What the family does

They plug it in. With a network cable it is ready. Without one, after a minute it opens a Wi-Fi called
**Pitch In Setup**. They join it with the password on the label, pick their own Wi-Fi on the page that opens, and type
its password. Then `http://pitchin.local` works on every phone at home. If they get a new router later, the setup Wi-Fi
comes back by itself after five minutes without a network.

## Updates

| Command | What happens |
|---|---|
| `make release` | Builds and signs the next version in `releases/`. Nothing leaves your computer |
| `make release-beta N=5` | Puts version 5 on GitHub. Devices with **Get early versions** on install it that night |
| `make release-main N=5` | Every device installs version 5 that night |

Keep your own device on early versions, and move a version to main after a few good days.

Between 3 and 4 at night a device makes a backup and looks for a newer version. It checks the signature, backs up again,
and starts the new version. If that does not work it goes back to the old version and the data from before, and does not
try that version again by itself. The same happens when the power goes out halfway. Parents see all this under
**Updates for this device** on the Family page, where they can also update right away or turn it off.

Devices only reach out, so nothing has to be opened on a router. You cannot see their data, and you do not know which
version they have. The Pi's own system installs its security updates too, and restarts at 5 at night when it has to.

Without internet a device keeps working. To update it, copy a folder from `releases/` to it and run
`sudo /opt/pitchin/run from <folder>`.

## When something is wrong

On the device: `sudo /opt/pitchin/run status`, `journalctl -u pitchin-nightly -u pitchin-asked -u pitchin-wifi`, and
`sudo /opt/pitchin/run backup`. Backups are in `/opt/pitchin/backups`, on the same card, so copy one off now and then.

`make test-device` tests updates and the Wi-Fi page on your computer, with throwaway data.
