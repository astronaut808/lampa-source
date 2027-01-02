# Проект

Astronaut Lampa — поддерживаемый форк [yumata/lampa-source](https://github.com/yumata/lampa-source):
big-bundle SPA (`app.js`, rollup+gulp, без кодоразделения), работает в домашней сети (Docker +
nginx-unprivileged, read-only, `:8090`) и на Hisense VIDAA через VidaaEdge (PWA-запись в меню ТВ).

Углублённые источники (не дублировать здесь): `docs/customizations.md` — таблица отличий и env-флагов;
`docs/architecture.md`; `docs/upstream-update.md` — процесс ребейза на upstream;
`docs/deployment.md`, `docs/hisense-installation.md`, `docs/playback-diagnostics.md`,
`docs/plugin-compatibility.md`, `docs/rollback.md`.

## Команды

```bash
npm ci                        # Node 22 (.nvmrc; в Dockerfile тот же 22)
npm run start                 # gulp watch + browser-sync → http://localhost:3000
npm run build                 # → build/web (app.js + синк public/**, lang, css)
npm test -- --run             # vitest --dir spec (юниты, без браузера)
npx vitest run spec/vpn_fixed_region.spec.js   # один файл — путь относительный
npm run test:browser          # Playwright — ТОЛЬКО с явного разрешения владельца (живой браузер)
```

CI (`.github/workflows/ci.yml`) на любой push/PR: `npm ci` → `npm test -- --run` → `npm run build`
(+ проверка `build/web/{index.html,app.js,custom/build-info.json}`) → docker-образы runtime+metrics →
смоук `/healthz` и POST `/metrics/startup` → Playwright на chromium+webkit против поднятого контейнера.
Docker-сборка сама гоняет `npm test -- --run && npm run build` в builder-стадии.

⚠️ `npm run build` регенерирует `public/css/app.css` и `plugins/*/css/*.css` (дрейф autoprefixer) —
шум не коммитить: после проверочного билда `git checkout -- plugins/ public/css/`.

## Стиль кода

Линтера/форматтера в репо НЕТ (ни eslint, ни prettier) — сверять с окружающим кодом:
4-пробела, одинарные кавычки, точки-запятой преимущественно без, модули = простые функции с
`export default {…}`, комментарии на русском. Бандл — ES5 через babel preset-env без browserslist
(цели не менять без причины; см. комментарий в `gulpfile.js`).

Флаг новой фичи — паттерн default-off в `src/custom/config.js`:

```js
myFeatureEnabled: RuntimeConfig.myFeatureEnabled === true,   // дефолт-on: X !== false
```

Принятый маркер осознанного ограничения:
`// shortcut: <лимит>, <когда апгрейдить>`.

Цепочка `LAMPA_*` (обязательна ПОЛНАЯ обвязка при новом флаге): env → `deploy/40-runtime-config.sh`
→ `window.LampaRuntimeConfig` → `src/custom/config.js` → код; плюс строки в `docker-compose.yaml`,
`deploy/compose.yaml`, `.env.example`, `public/runtime-config.js`, таблице `docs/customizations.md`.

Тесты: мокаются браузерные границы, модуль грузится реальным кодом в vm —
`loadBrowserModule('src/…', {window, document, Utils…})` из `spec/helpers/browser_module.js`;
образцы: `spec/startup_lazy_libs.spec.js`, `spec/player_pip.spec.js`.

## Структура

| Путь | Что внутри |
| --- | --- |
| `src/app.js` | bootstrap: `window.lampa_settings`, `Lampa.*` API-экспозиция |
| `src/interaction/` | плеер (`player/`: video, hls/vidaa/dash/mpegts, playback_info ◀/▶ движков, panel), настройки |
| `src/core/` | plugins, mirrors, vpn (регион), storage (IDB-first + localStorage-зеркало), account (CUB, upstream-owned) |
| `src/custom/` | форковая конфигурация: `config.js`, `advertising_policy.js`, `content_policy.js` |
| `src/utils/` | `utils.js` (`putScriptAsync`/`ensureLib`/`vendorUrl`/`qrcode`), метрики |
| `public/` | shipped-статика (index.html, `vender/*`, runtime-config.js) → попадает в образ |
| `index/` | legacy-шаблоны github/tizen/webos — pack-цепочки из gulpfile удалены |
| `deploy/` `metrics/` | nginx (one-origin `/metrics/*`, `/healthz`), entrypoint, compose; sidecar-сервер отчётов |
| `spec/` | vitest-юниты (`npm test`); `tests/browser/` — Playwright-e2e (CI гоняет сам, локально — с разрешения) |

## Коммиты и PR

- **Unit-revert**: один логический фикс = один коммит + свой тест, падавший до фикса; откат — точечный
  `git revert`. Формат (см. `git log`): `type(scope): русское описание`; в теле — фактические счётчики
  прогонов (`npm test -- --run`: N файлов / M тестов; `npm run build`: exit).
- База веток/PR — `custom/main` (см. `docs/upstream-update.md`); PR в неё автоматически публикует
  preview-образ в ghcr (`pr-preview.yml`); `latest` — только push/tag на `custom/main`.
- Чеклист живого ТВ перед мержем — в описании PR #13 (device-проверки автоматикой не покрыты).
- `docs/audit-*.md` и `docs/review/**` — пересылочные артефакты ревью, в git не коммитить.

## Нельзя

- **Тищить запросы на старт.** Синхронные `<script>` в `public/index.html` не добавлять; вендоры —
  только лениво через `Utils.ensureLib` (cooldown 5 мин). На старте грузится один `hls/hls.js`.
  Запрещено возвращать: `www.youtube.com/iframe_api`/`onYouTubeIframeAPIReady` (YouTube удалён
  намеренно, коммит `12edd9a7`; внешние моды, читающие `window.YT`, не поддерживаются),
  `./plugins_black_list.json`, `./plugins/modification.js`, cub `/plugin/sport|/plugin/tsarea` без
  `LAMPA_SERVICES_PLUGINS_ENABLED`.
- **Править вендор вслепую:** `public/vender/hls/hls.js` = 1.4.7 — legacy-ключи `manifestLoading*`
  он игнорирует (таймауты через `manifestLoadPolicy`, комментарий в `src/interaction/player/video/hls.js:109`).
- **Менять формы storage** (закладки, таймкоды, списки) без плана отката — их читают живые
  24/7-устройства, кривая миграция всплывает не сразу.
- **Трогать `src/core/account/`** без проверки: новый сетевой запрос? форма Storage-пейлоада
  (тогда флаг + откат)? совместимость `Lampa.*` с плагинами (`docs/plugin-compatibility.md`)?
  Код аккаунта upstream-owned — правки только для форк-специфичных проблем.
- **Deploy/публикация без владельца:** push в remote, ghcr-теги, `--auto`-согласия браузеру — нет.
- **Оживлять `index/tizen|webos`-пайплайны** и добавлять npm-зависимости ради строк кода (бандл — один
  IIFE, `npm ci` по lockfile).
- Удалять падающие тесты вместо фикса.

## Проверено / не проверено

Автоматика (локально и в CI): юниты, билд + артефакты, docker-смоук `/healthz` и `/metrics/*`,
Playwright-e2e (в CI). Живое ТВ (QR, `.mpd`, слабая линия, 48-часовая стабильность, PiP на VIDAA) —
только человек, чеклист в PR #13. Команды выше сверены с `package.json`, workflow-файлами и фактическими
прогонами; `npm run start`/`test:browser` в этом документе описаны по CI, запускались автором выборочно.
