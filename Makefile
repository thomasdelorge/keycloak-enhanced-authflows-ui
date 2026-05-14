.PHONY: jar theme build dev test

# Versioned name: keycloak-enhanced-authflows-ui-<theme.release>-keycloak-<KEYCLOAK_TAG>.jar
# Stable symlink for dev/docker-compose: keycloak-enhanced-authflows-ui.jar
THEME_JAR := themes/target/keycloak-enhanced-authflows-ui.jar
KEYCLOAK_TAG ?= latest

# Full theme bundle + JAR in one shot (same KEYCLOAK_TAG for admin/ and artifact name).
build: theme jar

jar:
	mvn -f themes/pom.xml clean package "-Dkeycloak.version=$(KEYCLOAK_TAG)" \
	  $$( [ -n "$${THEME_RELEASE_VERSION}" ] && printf '%s' "-Dtheme.release.version=$${THEME_RELEASE_VERSION}" )
	@cd themes/target && \
	  j="$$(ls -t keycloak-enhanced-authflows-ui-*.jar 2>/dev/null | head -1)" && \
	  test -n "$$j" && ln -sf "$$j" keycloak-enhanced-authflows-ui.jar

theme:
	@KEYCLOAK_TAG="$(KEYCLOAK_TAG)" ./scripts/build-admin-ui.sh

# Admin UI override unit tests (Vitest; Node 22+; no Keycloak clone).
test:
	@cd test && npm ci && npm test

# Keycloak + theme JAR + demo realm (dev/docker-compose.yml). Port 8888.
# Compose mounts the JAR only: after `make theme` you must run `make jar` (or `make build`).
dev:
	@cd dev && docker compose down
	@test -f $(THEME_JAR) || { echo "Missing $(THEME_JAR), run: make build (or make theme && make jar)" >&2; exit 1; }
	@ADMIN_THEME="$$(dirname $(THEME_JAR))/../src/main/resources/theme/enhanced-authflows/admin/theme.properties"; \
	  if [ -f "$$ADMIN_THEME" ] && [ "$$ADMIN_THEME" -nt $(THEME_JAR) ]; then \
	    echo "WARNING: admin bundle is newer than $(THEME_JAR). Run \`make jar\` (or \`make build\`) so Docker loads the new JS (revision stamp, etc.)." >&2; \
	  fi
	@cd dev && \
	  if [ -f ../.env ]; then docker compose --env-file ../.env -f docker-compose.yml up -d; \
	  else docker compose -f docker-compose.yml up -d; fi
	@DEV_PORT="$${DEV_PORT:-8888}" ./dev/scripts/wait-for-dev-stack.sh
	@echo ""
	@echo "Admin console: http://localhost:8888/admin/"
	@echo "Demo realm:    http://localhost:8888/realms/demo/account/"
	@echo "Login (bootstrap): admin / admin"
	@echo ""
