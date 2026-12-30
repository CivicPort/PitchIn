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
