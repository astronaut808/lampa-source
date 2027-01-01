# ADR 0001: Стратегия интеграции upstream Lampa 3.5.8 — merge вместо rebase

## Статус

Принято. Реализовано коммитом `6839b43c` (ветка `experiment/upstream-3.5.8`).

## Контекст

- Бэкенд CUB требует от клиента `app_version >= 3.5.4`; fork стоял на базе `cba1867f` (Lampa 3.5.3, 11.12.2026).
- Upstream `yumata/lampa-source` на `495d0fea` (Lampa 3.5.8, 55 коммитов поверх базы): новая архитектура зеркал (`hosts.js`, переписанный `mirrors.js`, `native_request.js`), mpegts.js, нормализация громкости (`level.js`), keyboard/storage/ads-правки.
- Fork несёт обязательный policy-слой (CustomConfig-гейты: реклама, телеметрия, друзья/presence, seasonal, shots) и VIDAA-4K playback-слой; contract закреплен 71 тестовым файлом.

## Решение

Интеграция **одним merge-коммитом** (`git merge upstream/main --no-commit` → разрешение → один коммит), не rebase:

1. История PR #2, 4–10 (и PR #11) — мержи upstream-ов паттерн репозитория; rebase переписал бы 4+ недели общей истории ветки `custom/main`.
2. GHCR-образы публикуются с sha-тегами коммитов; переписанная история рассинхронизировала бы уже выпущенные теги и деплои.
3. Merge сохраняет обе линии проверяемыми: blame политика гейтов остаётся на наших коммитах, upstream-логика — на их.

Разрешение конфликтов (13 файлов) по правилам: R1 — policy-гейты священны, upstream-код вставляется только НИЖЕ гейта; R2 — gulpfile мержится по смыслу обоих контрактов (наш build_revision/build-info/lang + их minify/error-exit), обязательны артефактные доказательства сборки; R3 — зависимости upstream принимаются, наши dev-deps остаются; R4 — наши спеки не удаляются, новые upstream-спеки принимаются как есть; R5 — архитектура зеркал upstream берётся целиком, наш кастом сохраняет только списки/строгую reset-логику; R6 — upstream-правки плеера принимаются, наши gated-пути (vidaa/hls/monitor) сохраняются 1:1, baseline-тесты перебазивируются на новый vanilla-код; R7 — lang мержится по ключам; R8 — assembly.json пересобирается; R9 — один merge-коммит, пост-правки отдельными коммитами.

## Отказные решения (осознанные отступления)

- **tmdb.js `full()`**: сохранён наш fail-fast (`status.stop()` + `onerror()`) вместо upstream `status.need -= 3` — прогрессивная отрисовка карточки (progressiveCardEnabled) не допускает `onComplite` без тела фильма.
- **normalization.js (add/add)**: взята база upstream (Level/boost/id) + точечно восстановлен наш hardening для слабых устройств (ленивый захват медиа, passthrough-bypass, опциональный canvas, отмена stale-кадров). Механический выбор любого берега ломал либо merged-вызывающих, либо `normalization_lifecycle.spec.js`.
- **uglify/minify в uglify_task**: upstream держит `.pipe(minify)` закомментированным — принято как есть, их артефактный контракт.

## Проверка

`npm ci`; `npm test -- --run` — 72 файла / 1000 тестов зелёные (включая `upstream_358`, `custom_mirrors`, `vidaa_playback` 45/45 без ре-бейса: FRAG/LEVEL vanilla-формы не менялись); `npm run build`: `build/web/app.js`/`index.html` непустые, ноль литералов `{__BUILD_REVISION__}`, валидный `build/web/custom/build-info.json`.

## Откат

Однокнопочный: `LAMPA_TAG=sha-300e3cd` (последний проверенный деплой на 3.5.3-базе) для контейнеров; ветка `experiment/upstream-3.5.8` не мержится в `custom/main` до ручного прогона на железе (VIDAA 4K, зеркала CUB, нормализация звука).
