C = sh scripts/cluster.sh
.PHONY: up down status logs backup wifi-on wifi-off restore destroy test e2e load test-backup
up down status logs backup wifi-on wifi-off destroy:
	@$(C) $@
restore:
	@$(C) restore "$(FILE)"
# The simple version, without Kubernetes: make simple-up, simple-down, simple-backup and so on.
S = sh scripts/simple.sh
.PHONY: simple-up simple-down simple-status simple-logs simple-backup simple-restore
simple-up simple-down simple-status simple-logs simple-backup:
	@WIFI="$(WIFI)" $(S) $(@:simple-%=%)
simple-restore:
	@$(S) restore "$(FILE)"
.PHONY: format
format:
	npm run format
test:
	npm run check
	npm test
# Both run against a temporary copy in its own namespace, never your own data.
e2e load:
	@NS=pitchin-test $(C) test-up
	@node scripts/$@.ts; r=$$?; NS=pitchin-test $(C) test-down; exit $$r
# Leaves the backups it made in backups/, holding test data only.
test-backup:
	@NS=pitchin-test $(C) test-up
	@sh scripts/test-backup.sh; r=$$?; NS=pitchin-test $(C) test-down; exit $$r
# The setup for a server on the internet, on this computer with throwaway data. See docs/HOSTING.md.
.PHONY: test-server
test-server:
	@sh scripts/test-server.sh

# Send the code to your server on the internet and update it. deploy.env says where it is.
.PHONY: deploy
deploy:
	@sh deploy/server/send.sh

# Versions for devices such as a Raspberry Pi. See docs/DEVICE.md.
.PHONY: release-key release release-beta release-main device test-device
release-key:
	@sh scripts/release.sh key
release:
	@N="$(N)" sh scripts/release.sh build
release-beta release-main:
	@N="$(N)" sh scripts/release.sh $(@:release-%=%)
# Set up a new Raspberry Pi over the network: make device PI=name@raspberrypi.local
device:
	@PI="$(PI)" sh deploy/device/send.sh
test-device:
	@sh scripts/test-wifi.sh
	@sh scripts/test-device.sh
