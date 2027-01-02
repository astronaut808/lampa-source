# Astronaut Lampa — операторский интерфейс (по образцу AWG-Forge).
# Все цели .PHONY; рецепты через $(NPM)/переменные; совместимо с GNU make 3.81
# (macOS) и sh/bash в CI. `gates`/`ci`/`docker-smoke` — зеркало шагов
# .github/workflows/ci.yml: менять синхронно. Список целей: make help.

NPM ?= npm
COMPOSE ?= docker compose

# Тулы: есть локальный бинарник — он, иначе docker-образ (см. define tool).
# Пины проверены на машине разработки pull/бинарником 2027-01-02.
# Комментарии к значениям — только отдельной строкой: make 3.81 сохраняет
# пробелы перед инлайн-комментарием, и они попадают в аргументы рецептов.
# = локальный semgrep 1.190.0, pull проверен
SEMGREP_IMAGE ?= semgrep/semgrep:1.190.0
# = локальный trivy 0.77.0; docker hub-теги с этой машины не читаются, берём ghcr
TRIVY_IMAGE ?= ghcr.io/aquasecurity/trivy:0.77.0
# = локальный gitleaks 8.30.1, pull проверен
GITLEAKS_IMAGE ?= ghcr.io/gitleaks/gitleaks:v8.30.1
# Docker Hub отдаёт только latest (фактически 1.7.12) — pin after first successful run
ACTIONLINT_IMAGE ?= rhysd/actionlint:latest
SEMGREP ?= semgrep
TRIVY ?= trivy
GITLEAKS ?= gitleaks
ACTIONLINT ?= actionlint
# hadolint — локальный бинарник, docker-фолбэка нет
HADOLINT ?= hadolint
# es-check 7.2.1 доказан на реальном бандле (ci.yml)
ESCHECK_VERSION ?= 7.2.1

# бюджет тот же, что в ci.yml frontend
BUNDLE_MAX_BYTES ?= 2300000
IMAGE ?= astronaut-lampa:local
METRICS_IMAGE ?= astronaut-lampa-metrics:local
# сеть и порт — как в e2e-джобе ci.yml
SMOKE_NETWORK ?= astronaut-lampa-ci
SMOKE_PORT ?= 18090
BUILD_REVISION ?= $(shell git rev-parse HEAD)

# $(call tool,<bin>,<docker-обёртка>) — единственный выбор «локальный бинарник
# иначе docker» для semgrep/trivy/gitleaks/actionlint; нет ни бинарника ни docker
# — make падает с внятным сообщением (skip — не вариант).
define tool
$(if $(shell command -v $(1) 2>/dev/null 2>&1),$(1),$(if $(shell command -v docker 2>/dev/null 2>&1),$(2),$(error Нужен «$(1)»: нет локального бинарника и нет docker — установите один из)))
endef

.PHONY: help install start debug test test-file guards build gates ci ci-full \
	check check-fast test-browser browser-install \
	security security-fast security-lint security-gitleaks security-trivy-fs \
	security-semgrep security-trivy-image \
	docker-build docker-build-metrics docker-up docker-down docker-smoke \
	updates updates-latest clean

# ——— Разработка ———

help: ## список целей с описаниями
	@grep -hE '^[a-zA-Z0-9_-]+:.*## ' $(MAKEFILE_LIST) | awk -F'## ' '{split($$1, t, ":"); printf "  %-22s %s\n", t[1], $$2}'

install: ## установка зависимостей строго по lockfile (Node 22, .nvmrc)
	$(NPM) ci

start: ## gulp watch + browser-sync → http://localhost:3000
	$(NPM) run start

debug: ## gulp debug
	$(NPM) run debug

test: ## vitest-юниты без браузера (spec/)
	$(NPM) test -- --run

test-file: ## один тест-файл: make test-file FILE=spec/xxx.spec.js
	@if [ -z "$(FILE)" ]; then echo "usage: make test-file FILE=spec/xxx.spec.js" >&2; exit 2; fi
	npx vitest run $(FILE)

# Отдельной целью: падают за секунды и ловят именно возврат сетевых запросов на
# старт и рассинхрон графа модулей — политику AGENTS «Нельзя» обычный test ловит
# только вместе со всем прогоном.
guards: ## быстрые стражи старта/графа модулей (bootstrap + init order)
	npx vitest run spec/module_init_order.spec.js spec/bundle_boot.spec.js

build: ## rollup+gulp сборка → build/web (BUILD_REVISION из git)
	BUILD_REVISION=$(BUILD_REVISION) $(NPM) run build

# ——— Гейты бандла: mirror of .github/workflows/ci.yml frontend job — менять синхронно ———

gates: build ## гейты бандла: артефакты, sh -n, ES5, forbidden-grep, бюджет размера
	sh -n deploy/40-runtime-config.sh
	test -s build/web/index.html
	test -s build/web/app.js
	test -s build/web/custom/build-info.json
	npx --yes es-check@$(ESCHECK_VERSION) es5 build/web/app.js
	@! grep -qE 'youtube\.com/iframe_api|onYouTubeIframeAPIReady|plugins_black_list\.json|plugins/modification\.js' build/web/app.js || { echo "FORBIDDEN: запрещённый старта-политикой код в бандле (AGENTS «Нельзя»)" >&2; exit 1; }
	@size=$$(wc -c < build/web/app.js); \
	echo "app.js: $$size bytes (budget < $(BUNDLE_MAX_BYTES))"; \
	test $$size -lt $(BUNDLE_MAX_BYTES); \
	echo "gzip: $$(gzip -c build/web/app.js | wc -c) bytes"

# ——— CI-композиции ———

# Порядок: тесты → стражи → сборка → гейты бандла → быстрый security.
# Зависимости НЕ ставит (ожидает node_modules после make install), docker не трогает.
ci: test guards build gates security-fast ## локальное зеркало CI без docker (порядок — см. комментарий)

# test-browser требует разрешения владельца на живой браузер (AGENTS) и docker-демона.
ci-full: ci docker-build docker-build-metrics docker-smoke test-browser ## ci + образы + docker-смоук + живые браузер-тесты

check: test test-browser ## прежняя семантика: юниты + живые браузер-тесты (браузер — с разрешения владельца)

check-fast: test guards ## быстрая проверка без сборки бандла и docker

# ——— Security ———
# Блокирующий режим по ТЗ (exit-code 1/--error), строже security-джобы ci.yml
# (там warn-only до разбора baseline). Актуально на 2027-01-02: gitleaks 47,
# trivy 35+2 — нужны .gitleaksignore/.trivyignore отдельным коммитом, до них
# цепочка краснеет на этих целях.

security-lint: ## actionlint (.github) + hadolint (Dockerfile) + sh -n deploy/*.sh scripts/*.sh
	@$(call tool,$(ACTIONLINT),docker run --rm -e RUN_LOCAL=true -w /tmp/github-actions -v "$$PWD:/tmp/github-actions" $(ACTIONLINT_IMAGE)) -ignore '"needs" section should not be empty|attempt appears unused'
	@$(HADOLINT) --ignore DL3025 Dockerfile
	@for f in deploy/*.sh scripts/*.sh; do sh -n $$f; done
	# shortcut: baseline находок ci.yml/Dockerfile на 2027-01-02; убрать -ignore/--ignore после фикса workflow/Dockerfile

security-gitleaks: ## gitleaks detect по git-истории (redact; находки = fail)
	@$(call tool,$(GITLEAKS),docker run --rm -v "$$PWD:/src" -w /src $(GITLEAKS_IMAGE)) detect --redact --no-banner --exit-code 1

# --include-dev-deps=false — современное имя флага --ignore-devdeps (trivy >= 0.5x).
security-trivy-fs: ## trivy fs: vuln+secret+misconfig, HIGH/CRITICAL, без dev-зависимостей
	@$(call tool,$(TRIVY),docker run --rm -v "$$PWD:/src" -w /src $(TRIVY_IMAGE)) fs --scanners vuln,secret,misconfig --include-dev-deps=false --severity HIGH,CRITICAL --exit-code 1 .

security-semgrep: ## semgrep p/default + .semgrep/lampa.yml (findings = fail)
	@$(call tool,$(SEMGREP),docker run --rm -v "$$PWD:/src" -w /src $(SEMGREP_IMAGE) semgrep) scan --error --config p/default --config .semgrep/lampa.yml .

security-fast: security-lint security-gitleaks security-trivy-fs security-semgrep ## security без long-pole trivy image — тот же набор, что в ci

security: security-fast security-trivy-image ## полный security: fast + trivy image собранного образа

# Образ сканируется только если собран — иначе skip-no-image (не красним за отсутствие артефакта).
security-trivy-image: ## trivy image $(IMAGE) (skip-no-image если образ не собран)
	@if docker image inspect $(IMAGE) >/dev/null 2>&1; then \
		$(call tool,$(TRIVY),docker run --rm -v /var/run/docker.sock:/var/run/docker.sock $(TRIVY_IMAGE)) image --severity HIGH,CRITICAL --exit-code 1 $(IMAGE); \
	else \
		echo "skip-no-image: $(IMAGE) не собран — выполните make docker-build"; \
	fi

# ——— Docker ———

docker-build: ## собрать runtime-образ $(IMAGE) с BUILD_REVISION из git
	docker build --target runtime --build-arg BUILD_REVISION=$(BUILD_REVISION) -t $(IMAGE) .

docker-build-metrics: ## собрать metrics-образ $(METRICS_IMAGE) (target metrics)
	docker build --target metrics -t $(METRICS_IMAGE) .

docker-up: ## поднять стенд deploy/compose.yaml (образы :local)
	$(COMPOSE) -f deploy/compose.yaml up -d

docker-down: ## снять стенд deploy/compose.yaml (+volume метрик)
	$(COMPOSE) -f deploy/compose.yaml down --volumes

# Запуск как в e2e-джобе ci.yml: отдельная сеть, сайдкар обязан быть по имени
# `metrics` (nginx проксирует http://metrics:9100), read-only/tmpfs/no-new-privileges/
# cap-drop; trap чистит контейнеры и сеть на любом выходе.
docker-smoke: ## docker-смоук /healthz + /metrics как в e2e-джобе ci.yml (нужны оба образа)
	@docker image inspect $(IMAGE) >/dev/null 2>&1 || { echo "нет $(IMAGE) — выполните make docker-build" >&2; exit 1; }
	@docker image inspect $(METRICS_IMAGE) >/dev/null 2>&1 || { echo "нет $(METRICS_IMAGE) — выполните make docker-build-metrics" >&2; exit 1; }
	@set -eu; \
	trap 'docker rm -f astronaut-lampa-ci metrics >/dev/null 2>&1 || true; docker network rm $(SMOKE_NETWORK) >/dev/null 2>&1 || true' EXIT; \
	docker network create $(SMOKE_NETWORK) >/dev/null; \
	docker run --rm -d --name metrics --network $(SMOKE_NETWORK) -e SYNTHETIC_MONITORING_ENABLED=false $(METRICS_IMAGE) >/dev/null; \
	docker run --rm -d --name astronaut-lampa-ci --network $(SMOKE_NETWORK) -p 127.0.0.1:$(SMOKE_PORT):8080 --read-only --tmpfs /tmp:size=16m,mode=1777 --tmpfs /var/cache/nginx:size=16m,mode=0755,uid=101,gid=101 --security-opt no-new-privileges:true --cap-drop ALL $(IMAGE) >/dev/null; \
	ok=0; \
	for i in $$(seq 1 20); do \
		if curl -fsS http://127.0.0.1:$(SMOKE_PORT)/healthz >/dev/null 2>&1; then ok=1; break; fi; \
		sleep 1; \
	done; \
	if [ $$ok -ne 1 ]; then echo "healthz не поднялся за 20s" >&2; docker logs astronaut-lampa-ci; exit 1; fi; \
	curl -fsS http://127.0.0.1:$(SMOKE_PORT)/ >/dev/null; \
	curl -fsS -X POST http://127.0.0.1:$(SMOKE_PORT)/metrics/startup -H 'Content-Type: application/json' --data '{"schema_version":1,"totals":{"ui_visible_ms":1234}}'; \
	echo; \
	curl -fsS http://127.0.0.1:$(SMOKE_PORT)/metrics | grep 1234

# ——— Обслуживание ———

# Browser-e2e (Playwright); запуск живого браузера — только с явного разрешения владельца (AGENTS).
test-browser: ## браузер-e2e через scripts/test-browser.sh (живой браузер — с разрешения)
	sh scripts/test-browser.sh

browser-install: ## установить браузеры Playwright (chromium, webkit)
	npx playwright install chromium webkit

updates: ## npm outdated (soft) + напоминание о lockfile-гигиене
	@$(NPM) outdated || true
	@echo "package-lock.json правится только осознанным апгрейдом: отдельный PR с npm test + build"

updates-latest: ## npm outdated без сглаживания (info-only; exit!=0 если есть устаревшие)
	@$(NPM) outdated

clean: ## удалить артефакты сборки/тестов (node_modules и public не трогает)
	rm -rf build dest playwright-report test-results
