# Календарь звонков (продолжение)


[![hexlet-check](https://github.com/Chepubelka/ai-for-developers-project-387/actions/workflows/hexlet-check.yml/badge.svg)](https://github.com/Chepubelka/ai-for-developers-project-387/actions/workflows/hexlet-check.yml)
[![CI](https://github.com/Chepubelka/ai-for-developers-project-387/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Chepubelka/ai-for-developers-project-387/actions/workflows/ci.yml)

[Открыть приложение первого проекта на Railway](https://call-booking-production-053aa903.up.railway.app/booking).

## Описание проекта

«Календарь звонков» — упрощённый сервис бронирования времени по мотивам Cal.com. Владелец календаря один и задан заранее: он создаёт типы встреч с названием, описанием и длительностью и просматривает предстоящие записи. Гость без регистрации выбирает тип встречи, смотрит доступное время и бронирует слот. Авторизации, личных кабинетов и интеграций с внешними календарями нет.

Бронирование доступно на ближайшие 14 календарных дней, начиная с завтрашнего дня. Часы работы владельца — с 09:00 до 17:00, часовой пояс — `Europe/Moscow`; предлагаемые начала встреч идут с шагом 30 минут. Длительность встречи определяется её типом. Нельзя бронировать пересекающиеся интервалы, в том числе для разных типов встреч и при одновременных запросах; новая встреча может начинаться ровно в момент окончания предыдущей.

MVP реализует каталог и административное создание типов встреч, просмотр доступности, создание бронирований и список предстоящих записей владельца. Административная часть не требует входа и предназначена для демонстрации. Email-уведомлений нет.

Учебный проект Хекслета: https://ru.hexlet.io/programs/ai-for-developers
Как это должно работать: https://files.hexlet.app/a/2ipc5m

В этом репозитории продолжается работа над проектом с интеграцией агентов в GitHub. [Трекер и ссылки на материалы первого проекта](docs/agents/issue-tracker.md).

## Стек

- Frontend: React, TypeScript, Vite, Tailwind CSS и компоненты shadcn/ui.
- Контракт API: из TypeSpec генерируется OpenAPI 3.1, а из OpenAPI — TypeScript SDK (`@hey-api/openapi-ts`), Go-модели и HTTP-маршруты (`oapi-codegen`).
- Backend: Go, HTTP-сервер стандартной библиотеки, слои domain/application/ports/adapters.
- Инструменты и проверки: mise, hk, pitchfork, golangci-lint, Oxlint/Oxfmt, Vitest.

## Установка

Установите [mise](https://mise.jdx.dev/getting-started.html), затем выполните:

```bash
git clone https://github.com/Chepubelka/ai-for-developers-project-387.git
cd ai-for-developers-project-387
mise trust
mise install --locked
mise run install
```

## Использование

Запустить локальные backend и frontend:

```bash
mise run dev
```

Frontend: http://127.0.0.1:5173
Backend smoke endpoint: http://127.0.0.1:8080/health

Остановить фоновые процессы:

```bash
mise daemons stop
```

Сгенерировать OpenAPI, SDK и Go-код после изменения TypeSpec-контракта.

```bash
mise run generate
```

Запустить все текущие проверки (линтеры, проверку типов, тесты, дымовую проверку и сборки):

```bash
mise run check
```

Git-хуки hk устанавливаются в текущем клоне командой `mise exec -- hk install --mise`.

## Агент OpenCode в GitHub Issues

[OpenCode issue agent](.github/workflows/opencode.yml) помогает разобраться в задаче и обновить README. Воркфлоу запускается на событии `issue_comment` с типом `created`. Он принимает команды в issues от владельца, участника организации или коллаборатора с правом записи в репозиторий. Комментарии ботов и комментарии в PR пропускаются, включая PR из форков. Раннер использует коммит основной ветки из события.

| Команда в новом комментарии | Результат |
| --- | --- |
| `/oc explain this issue` | Объяснение текущей задачи в комментарии. |
| `/oc ask <вопрос>` | Ответ на вопрос о задаче или репозитории в комментарии. |
| `/oc docs <запрос>` | Изменение корневого `README.md` в отдельном PR, если есть правки. Ссылка на PR появляется в комментарии. |

Раннер устанавливает OpenCode CLI `2.4.0`, восстанавливает 39 навыков первого проекта из закреплённого коммита `mattpocock/skills` и вызывает `opencode run` с моделью `opencode/deepseek-v4.1-flash-free`. Агент читает `AGENTS.md` и настройки трекера, меток и домена из `docs/agents/`. Правило `external_directory` в `opencode.json` запрещает доступ файловых инструментов за пределы рабочей копии. Оба профиля агента запрещают shell, а профиль для документации разрешает править только `README.md`.

Для запуска добавьте два Actions Secrets репозитория.

- `OPENCODE_API_KEY` — API-ключ OpenCode Console для вызова модели. Пока секрет отсутствует, закреплённая бесплатная модель использует публичный доступ Console.
- `AGENT_GITHUB_TOKEN` — fine-grained PAT только для этого репозитория с правом **Read and write** для **Contents** и **Pull requests**. Воркфлоу использует его при создании ветки и PR. Чтение задачи и публикация комментария идут через `GITHUB_TOKEN`.

Проверка доступа ограничена двумя минутами, задание агента — 15 минутами, а вызов OpenCode — 10 минутами. Для всего репозитория может одновременно выполняться одна команда и ожидать одна. Новый запрос заменяет ожидающий. Комментарий со ссылкой на прогон появляется в issue, а журнал доступен на вкладке [Actions](https://github.com/Chepubelka/ai-for-developers-project-387/actions/workflows/opencode.yml).

## Запуск в Docker

```bash
docker build -t call-booking .
docker run --rm -e PORT=18080 -p 127.0.0.1:18080:18080 call-booking
```

Откройте [страницу гостя](http://127.0.0.1:18080/booking) или [страницу владельца](http://127.0.0.1:18080/admin). Интерфейс и API работают через один порт. Контейнер автоматически запускается на `0.0.0.0:$PORT`. По умолчанию в образе задан порт `8080`. Для запуска внешний сервис или база данных не нужны.

## Публикация и MCP

1. Для входа через OAuth выполните `codex mcp add render --url https://mcp.render.com/mcp --oauth-client-id codex` и подтвердите вход в браузере. Для входа по API-ключу скопируйте секцию Render из [шаблона MCP](docs/agents/hosting-mcp.toml) в `.codex/config.toml` доверенного проекта и передайте ключ через переменную окружения `RENDER_API_KEY` перед запуском Codex. [Документация Render MCP](https://render.com/docs/mcp-server)
2. Выберите рабочее пространство Render и создайте Blueprint из ветки с `render.yaml`. Render соберёт образ из корневого `Dockerfile`, выставит `PORT` и будет проверять `/health`. Ссылка на приложение появится в карточке веб-сервиса. [Документация Render Blueprint](https://render.com/docs/blueprint-spec)
3. Если Render недоступен, подключите секцию Railway из того же шаблона и выполните `codex mcp login railway`. Создайте сервис из ветки с корневым `Dockerfile` и сгенерируйте публичный домен в разделе **Networking**. Railway сам выставит `PORT`. [Документация Railway MCP](https://docs.railway.com/cli/mcp), [публичная сеть Railway](https://docs.railway.com/networking/public-networking)

Для проверки развёрнутого приложения подставьте его адрес в `E2E_BASE_URL` и выполните `mise run test:e2e`. Тест создаёт тип встречи и запись, проверяет список владельца и ожидает HTTP `409` при записи на тот же слот.

Типы встреч и бронирования хранятся в памяти одного экземпляра приложения и сбрасываются после перезапуска контейнера или нового деплоя. Для публичной демонстрации используйте тестовые имена и адреса электронной почты, поскольку список владельца доступен без авторизации.

---

<details>
<summary>Автоматические тесты Хекслета</summary>

Тесты запускаются на каждый коммит. За запуск отвечает файл `.github/workflows/hexlet-check.yml` — не удаляйте и не переименовывайте ни его, ни репозиторий.

</details>

## О Хекслете

[Хекслет](https://ru.hexlet.io/) — школа программирования: авторские программы обучения с практикой, поддержкой наставников и реальными проектами, которые остаются в резюме. Этот репозиторий — один из таких проектов.
