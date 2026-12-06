# Shortcuts for the commands used when testing WAW Tasks by hand. Each target runs a command that already exists.
# Run `make` for the list.

DOCKER ?= docker
COMPOSE ?= $(DOCKER) compose
PORT = $(if $(WAW_PORT),$(WAW_PORT),3000)
IP ?= $(shell ipconfig getifaddr en0 2>/dev/null)

.DEFAULT_GOAL := help

.PHONY: help up down logs ps health setup-code token reset desktop mobile web install check caddy up\:lan

help: ## List the targets
	@echo 'Usage: make <target> [VAR=value]'
	@echo
	@awk '/^[a-zA-Z_\\:-]+: ## / {name = $$0; sub(/: ## .*/, "", name); gsub(/\\/, "", name); desc = $$0; sub(/^[^#]*## /, "", desc); printf "  %-12s %s\n", name, desc}' $(MAKEFILE_LIST)
	@echo
	@echo 'Variables:'
	@echo '  PUBLIC_URL   public address of the server (up)'
	@echo '  WAW_PORT     port on 127.0.0.1, default 3000 (up, health, caddy)'
	@echo '  CONFIRM=yes  confirm the deletion (reset)'
	@echo '  IP           address of this Mac on the LAN (caddy, up:lan)'

up: ## Build and start the server and Postgres in Docker
	$(COMPOSE) up -d --build

down: ## Stop the containers (keeps the data)
	$(COMPOSE) down

logs: ## Follow the server log
	$(COMPOSE) logs -f server

ps: ## List the containers
	$(COMPOSE) ps

health: ## Ask the server for its health
	curl -fsS http://127.0.0.1:$(PORT)/health
	@echo

setup-code: ## Print the first-run setup code from the server log
	@id=$$($(COMPOSE) ps -q server); \
	if [ -z "$$id" ]; then echo 'The server is not running: start it with "make up".' >&2; exit 1; fi; \
	started=$$($(DOCKER) inspect -f '{{.State.StartedAt}}' "$$id") && [ -n "$$started" ] || { echo 'Could not read when the server container started.' >&2; exit 1; }; \
	logs=$$($(DOCKER) logs --since "$$started" "$$id" 2>&1) || { echo 'Could not read the server log.' >&2; exit 1; }; \
	code=$$(printf '%s\n' "$$logs" | grep -o 'waw_setup_[A-Za-z0-9_-]*' | tail -n 1); \
	if [ -z "$$code" ]; then echo 'No setup code in the server log since it started: the server is already claimed, or it is still starting (try again in a few seconds).' >&2; exit 1; fi; \
	echo "$$code"

token: ## Issue a new access token (prints it as JSON)
	$(COMPOSE) exec server node dist/auth/token-cli.js issue

reset: ## Delete all data, containers and volumes (needs CONFIRM=yes)
	@if [ "$(CONFIRM)" != "yes" ]; then echo 'This deletes all data (the Postgres volumes). Run: make reset CONFIRM=yes' >&2; exit 1; fi
	$(COMPOSE) down -v

desktop: ## Start the desktop app (Electron)
	pnpm build:shared
	pnpm --filter @waw/desktop start

mobile: ## Start the mobile app (Expo)
	pnpm --filter @waw/mobile start

web: ## Start the web client dev server
	pnpm --filter @waw/api-contract build
	pnpm --filter @waw/web dev

install: ## Install dependencies from the lockfile
	pnpm install --frozen-lockfile

check: ## Run the full check (scripts/check.sh)
	scripts/check.sh

caddy: ## HTTPS proxy for phones on the LAN (macOS; start the server with PUBLIC_URL=https://<IP>:8443)
	@command -v caddy >/dev/null 2>&1 || { echo 'caddy is not installed: brew install caddy' >&2; exit 1; }
	@[ -n "$(IP)" ] || { echo 'No IP address on en0: pass one, make caddy IP=192.168.0.10' >&2; exit 1; }
	caddy reverse-proxy --from https://$(IP):8443 --to 127.0.0.1:$(PORT) --internal-certs --disable-redirects

up\:lan: ## Start the server for phones on the LAN (PUBLIC_URL from IP) and the HTTPS proxy
	@command -v caddy >/dev/null 2>&1 || { echo 'caddy is not installed: brew install caddy' >&2; exit 1; }
	@[ -n "$(IP)" ] || { echo 'No IP address on en0: pass one, make up:lan IP=192.168.0.10' >&2; exit 1; }
	PUBLIC_URL=$(if $(PUBLIC_URL),$(PUBLIC_URL),https://$(IP):8443) $(COMPOSE) up -d --build
	@echo 'Server: $(if $(PUBLIC_URL),$(PUBLIC_URL),https://$(IP):8443) (phones on the LAN; the Caddy root must be trusted)'
	@$(MAKE) --no-print-directory caddy IP=$(IP)
