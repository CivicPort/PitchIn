C = sh scripts/cluster.sh
.PHONY: up down status logs admin-code backup restore destroy test e2e load test-backup
up down status logs admin-code backup destroy:
	@$(C) $@
restore:
	@$(C) restore "$(FILE)"
test:
	npm run check
	npm test
# Both run against a temporary copy in its own namespace, never your own data.
e2e load:
	@SETUP_CODE=betlocal-test-only NS=betlocal-test $(C) test-up
	@node scripts/$@.ts; r=$$?; NS=betlocal-test $(C) test-down; exit $$r
# Leaves the backups it made in backups/, holding test data only.
test-backup:
	@SETUP_CODE=betlocal-test-only NS=betlocal-test $(C) test-up
	@sh scripts/test-backup.sh; r=$$?; NS=betlocal-test $(C) test-down; exit $$r
