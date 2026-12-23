# AGENTS.md

## Structure
- `backend/` is a separate Go module. Entry point: `cmd/api`; health flow: `internal/health/{domain,application,ports,adapters/httpapi}`.
- Root pnpm workspace contains `contract/` (TypeSpec) and `web/` (Vite/React). The generated OpenAPI document drives the TypeScript SDK in `web/src/client/` and Go routes and models in `backend/internal/apicontract/server.gen.go`.

## Commands
- Setup: `mise trust`, then `mise install --locked` and `mise run install`.
- Run locally: `mise run dev`; daemons use ports 8080 (API) and 5173 (web), with Vite proxying `/api` to the API. Inspect/stop them with `mise daemons status` / `mise daemons stop`.
- `mise run check` is the canonical quality gate and the command used by CI. It checks the tool lock, validates hk, regenerates and checks API artifacts, then runs lint, typecheck, tests, and builds.
- Run lint separately with `mise run lint`. Focused tests include `mise run test:backend`, `mise run test:smoke`, `mise run test:web`, `mise run test:sdk`, and `mise run test:contract`.
- Run the browser booking flow with `mise run test:e2e` and regenerate API artifacts with `mise run generate`.
- Install local Git hooks with `mise exec -- hk install --mise`.

## Rules
- TypeSpec is the API source of truth. Regenerate OpenAPI, the TypeScript SDK, and the Go API with `mise run generate`; do not hand-edit generated files.
- Leave `.github/workflows/hexlet-check.yml` unchanged; project CI belongs in `.github/workflows/ci.yml`.
- Use Conventional Commits (`feat:`, `fix:`, `docs:`, etc.).
- Every implementation commit must reference its GitHub issue in the subject, e.g. `feat: create meeting type (#10)`.

## Agent skills

GitHub Actions restores the 39 skills from the first project's pinned `mattpocock/skills` revision into `.opencode/skills/`. Invocation and secret setup are documented in [README.md](README.md#агент-opencode-в-github-issues).

### Issue tracker

Задачи ведутся в GitHub Issues этого репозитория через `gh`. См. `docs/agents/issue-tracker.md`.

### Triage labels

Используются стандартные метки: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. См. `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` в корне и ADR в `docs/adr/`. См. `docs/agents/domain.md`.
