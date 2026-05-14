# Development

Install the theme on a real Keycloak instance: [README.md](../README.md) in the repo root. This page covers cloning, building the JAR, Keycloak version alignment, CI, where the React overrides live, and the local Docker smoke stack.

## Build from source

Prerequisites: Java 21+, Maven, Node 22+, git, [pnpm](https://pnpm.io/) (via `corepack`).

```bash
export KEYCLOAK_TAG=26.6.1
corepack enable && corepack prepare pnpm@10.33.2 --activate   # once per machine
make build    # runs make theme then make jar (same KEYCLOAK_TAG end-to-end)
```

Use `make build` from the repo root when you want a guaranteed fresh admin bundle and JAR. For CI or special cases you can still call `make theme` and `make jar` separately.

Gitignored build output: `themes/.../enhanced-authflows/admin/`, cache directory `.cache/keycloak-js/<tag>/` (the tag is the value of `KEYCLOAK_TAG`, for example `latest` or `26.6.1`).

## Local Docker stack

- Port `8888` on the host maps to Keycloak HTTP `8080` inside the container.
- Theme JAR: `../themes/target/keycloak-enhanced-authflows-ui.jar` mounted read-only into `/opt/keycloak/providers/`.
- Realm JSON under `realms/` is imported on startup (`--import-realm`).
- After startup, `dev/scripts/wait-for-dev-stack.sh` calls `apply-master-admin-theme.sh` on the host (curl against Admin REST) so realm `master` uses admin theme `enhanced-authflows`.

### Start

From the repository root (JAR required):

```bash
make build
make dev
```

`make dev` starts Compose, then `dev/scripts/wait-for-dev-stack.sh` waits until Keycloak answers on port `8888` (`/health/ready` or `/`), applies the master admin theme via the Admin API, then prints URLs.

Default bootstrap user: `admin` / `admin` (`KC_BOOTSTRAP_ADMIN_*` in `.env`).


### Stop

```bash
cd dev && docker compose down
```
