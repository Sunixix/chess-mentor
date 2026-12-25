# Разработка Chess Mentor

[Подготовка Windows, сборка и проверки Tauri](TAURI.md#сборка) · [Архитектура и MCP](ARCHITECTURE.md)

Ветка `tauri` содержит Windows-приложение. После `npm ci` команда `npm start` пересобирает и запускает приложение. Для упаковки установщика используй `npm run dist`. Команда `npm run test:transition` запускает старую оболочку Electron на временном профиле, затем проверяет данные и прежний адаптер в Tauri. Electron нужен для этого теста и не входит в релиз.

| Модуль | Назначение |
|---|---|
| `src-tauri/src/main.rs` | Окно и меню |
| `src-tauri/src/storage.rs` | Доска, файлы и перенос данных |
| `src-tauri/src/bridge.rs` | Локальный API и подключение MCP |
| `src-tauri/src/bin/chess-mentor-mcp.rs` | Сервер stdio |
| `src-tauri/webview.js` | Соединение интерфейса с Rust, Stockfish в Web Worker |
| `board-core.js` | Проверка ходов, дерево, версии и анализ |
| `mentor-tools.js` | Схемы и обработчики семи инструментов |
| `public/app.js` | Интерфейс доски и библиотеки |
| `scripts/prepare-tauri.js` | Упаковка ресурсов и генерация схем MCP |

## Обновление дебютного справочника

В репозитории есть готовый `openings.json`. Для обычного запуска и сборки интернет для справочника не нужен. Источник — [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings/tree/48a8c0e733facfdc9a3723fe882e51ec28014074) под CC0-1.0.

Для обновления зафиксируй новую ревизию в [scripts/build-openings.js](../scripts/build-openings.js), затем выполни `node scripts/build-openings.js`. Если уже есть исходные файлы от `a.tsv` до `e.tsv` указанной ревизии, передай их каталог первым аргументом. Скрипт проверяет SAN и собирает индекс. Запусти `node --test` и `npm run build:tauri && npm run test:tauri`. Русские названия дополняются в [opening-names.js](../opening-names.js).

В Windows-сборке Tauri используются только иконки Lucide, указанные в разметке. Сквозной тест проверяет их наличие.
