# Трекер задач: GitHub

Задачи и спецификации этого проекта ведутся в [GitHub Issues репозитория `Chepubelka/ai-for-developers-project-387`](https://github.com/Chepubelka/ai-for-developers-project-387/issues). Для операций используйте `gh` из клона этого репозитория. При работе из другого каталога передавайте `--repo Chepubelka/ai-for-developers-project-387` или указывайте полный путь репозитория в `gh api`.

## Контекст первого проекта

- [Исходная спецификация MVP анонимного бронирования календаря](https://github.com/Chepubelka/ai-for-developers-project-386/issues/8).
- [Сводка решений в карте Wayfinder](https://github.com/Chepubelka/ai-for-developers-project-386/issues/1#decisions-so-far). Отдельные обсуждения решений доступны в задачах № 2–7 по ссылкам из спецификации.

## Соглашения

- **Создать задачу:** `gh issue create --title "..." --body "..."`. Для многострочного текста используйте heredoc.
- **Прочитать задачу:** `gh issue view <number> --json number,title,body,labels,comments`.
- **Список задач:** `gh issue list --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'`, добавляя подходящие фильтры `--label` и `--state`.
- **Связать дочернюю задачу с родительской:** используйте `gh issue create --parent <parent> ...` или затем `gh issue edit <parent> --add-sub-issue <child>` (требуется `gh` 2.94+). В более старой версии используйте `gh api --method POST repos/<owner>/<repo>/issues/<parent>/sub_issues -F sub_issue_id=<child-db-id>`. Если подзадачи недоступны, добавьте в начало описания дочерней задачи `Part of #<parent>`.
- **Зависимости:** используйте нативные зависимости GitHub Issues — `gh issue create --blocked-by <n>,<n> ...` или `gh issue edit <child> --add-blocked-by <blocker>` (требуется `gh` 2.94+). В более старой версии: `gh api --method POST repos/<owner>/<repo>/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`. Здесь нужен числовой database id блокирующей задачи, не её номер `#` и не `node_id`; получить его можно через `gh api repos/<owner>/<repo>/issues/<n> --jq .id`. Если зависимости недоступны, укажите в начале описания `Blocked by: #<n>, #<n>`. Задача разблокирована, когда закрыты все её блокеры.
- **Число открытых блокеров:** `gh api repos/<owner>/<repo>/issues/<n> --jq .issue_dependencies_summary.blocked_by` (0 означает, что задачу можно начинать). `gh issue view <n> --json blockedBy` включает и закрытые блокеры, поэтому для подсчёта открытых используйте `--jq '[.blockedBy.nodes[] | select(.state == "OPEN")] | length'`.
- **Комментарий:** `gh issue comment <number> --body "..."`.
- **Добавить или убрать метки:** `gh issue edit <number> --add-label "..."` / `--remove-label "..."`
- **Закрыть задачу:** сначала оставьте объяснение через `gh issue comment <number> --body "..."`, затем выполните `gh issue close <number>`. Для уже закрытой задачи `gh issue close --comment` может отбросить комментарий, хотя команда завершится с кодом 0.

Определяйте репозиторий по `git remote -v`; `gh` автоматически использует его из клона.

Создавайте задачи только в собственном репозитории пользователя. Не создавайте их в `mattpocock/skills`, если пользователь не владеет этим репозиторием. В форке `gh` может выбрать родительский репозиторий: перед первым созданием задачи проверьте `gh repo view --json nameWithOwner` и уточните у пользователя, если это не его репозиторий.

## Pull request как источник задач для triage

**Считать ли PR источником запросов: нет.** Оставьте это значение выключенным, если внешний PR не должен попадать в очередь triage.

Если значение переключено на `yes`, обрабатывайте PR теми же метками и состояниями, используя команды `gh pr`:

- **Прочитать PR:** `gh pr view <number>`, затем `gh pr view <number> --comments` (не в TTY эта команда выводит только комментарии, не описание) и `gh pr diff <number>`.
- **Найти внешние PR для triage:** `gh api --paginate 'repos/{owner}/{repo}/pulls?state=open' --jq '.[] | select(.author_association | IN("OWNER","MEMBER","COLLABORATOR") | not) | {number, title, author: .user.login, author_association, labels: [.labels[].name]}'`.
- **Комментировать, добавлять метки или закрывать:** `gh pr comment`, `gh pr edit --add-label` / `--remove-label`, `gh pr close`.

GitHub использует общую нумерацию для issues и PR, поэтому `#42` может обозначать любой из них: сначала проверьте `gh pr view 42`, затем при необходимости `gh issue view 42`.

## Когда навык просит опубликовать задачу в трекере

Создайте GitHub Issue.

## Когда навык просит получить связанную задачу

Прочитайте её способом, указанным выше в разделе **Прочитать задачу**.

## Операции Wayfinder

Карта — одна задача с дочерними задачами; в ней хранятся разделы Notes / Decisions-so-far / Fog.

- **Карта:** создайте задачу с меткой `wayfinder:map`: `gh issue create --label wayfinder:map`.
- **Дочерняя задача:** свяжите её с картой как GitHub sub-issue (см. выше). Если sub-issues недоступны, добавьте дочернюю задачу в список задач карты и поместите `Part of #<map>` в начало её описания. Используйте метку `wayfinder:<type>` (`research` / `prototype` / `grilling` / `task`). После назначения исполнитель становится ответственным за задачу.
- **Блокировки:** следуйте соглашению из раздела **Зависимости**.
- **Выбор следующей задачи:** среди открытых дочерних задач без исполнителя и открытых блокеров берите первую по порядку карты. Запрос: `gh api --paginate repos/{owner}/{repo}/issues/<map>/sub_issues --jq '.[] | select(.state == "open" and (.assignees | length) == 0 and .issue_dependencies_summary.blocked_by == 0) | "#\(.number) \(.title)"'`. Если sub-issues недоступны, проверяйте список задач карты и исключайте задачи с исполнителем или открытой строкой `Blocked by`.
- **Взять задачу:** `gh issue edit <n> --add-assignee @me` — первая операция записи в рамках сессии.
- **Завершить:** `gh issue comment <n> --body "<answer>"`, затем `gh issue close <n>`, после чего добавьте ссылку на контекст (gist + ссылка) в раздел `## Decisions so far` карты.
