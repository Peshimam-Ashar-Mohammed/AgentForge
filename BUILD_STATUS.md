# AgentForge Build Status

## Environment
- Java: 21.0.11 LTS
- Maven: 3.9.11
- Node: v24.12.0 / npm: 11.6.2
- Docker: Not installed on this host (Dockerfiles + `docker-compose.yml` authored; runtime verified via `local` H2 PostgreSQL-mode profile executing identical Flyway `V1__init.sql`)

## Completed
- [x] Project scaffolding, Flyway `V1__init.sql`, PostgreSQL + `local` + `test` Spring profiles
- [x] JPA domain model & 8 Spring Data repositories
- [x] Tool Registry with 6 schema-validated tools (`calculator`, `datetime`, `http_get`, `github_repo`, `text_json`, `workflow_log`) + SSRF validator
- [x] Provider-independent LLM adapter (`MockLlmProvider` + `OpenAiCompatibleLlmProvider` + `LlmProviderRouter`)
- [x] Bounded `AgentExecutor` (`maxSteps`, `maxDurationSeconds`, `maxRetries`, `tokenBudget`, loop detection, tool allowlist, cancellation)
- [x] Workflow Execution Engine with sequential steps, **safe conditional branching (`CONDITION`)**, retries, template interpolation, pause/resume human approval, validated structured reports, re-run endpoint, and audit logging
- [x] JWT authentication, BCrypt password hashing, **RBAC `@PreAuthorize` enforcement (`ADMIN`/`OPERATOR` vs read-only `VIEWER`)**, CORS, global error handling
- [x] Seeded demo admin, 2 agents, and **3 demonstration workflows**:
  1. `Research my GitHub repository and generate a project report`
  2. `Production Change Gate (Human Approval)`
  3. `Conditional Triage Router (Branching)`
- [x] React + TypeScript + Vite + Tailwind UI:
  - Login, Overview, Workflows (with **Custom Run Input modal** + background async toggle), Visual Workflow Builder (with **Condition Branch** step & `On True`/`On False` selectors), Agents, Tools (schema + live test runner), Executions (live polling, **Re-run**, **Cancel**, **JSON/Markdown report export**, **Action Payload Preview** in approval gate), Settings (LLM status, security posture, audit trail), dark/light theme
- [x] `backend/Dockerfile`, `frontend/Dockerfile`, `frontend/nginx.conf`, `docker-compose.yml`, `.github/workflows/ci.yml`, `README.md`, `.env.example`
- [x] Verified screenshots saved in `docs/screenshots/`

## Verification Results
- Backend Maven tests (`mvn -B package`): **17/17 passed**
  - `AgentExecutorBoundsTest`: 3/3
  - `ToolRegistryAndValidationTest`: 7/7
  - `WorkflowExecutionIntegrationTest`: 7/7 (GitHub demo report, human approval pause/resume, failure & retry, JWT auth, **conditional branching true/false**, **RBAC VIEWER 403**, **CRUD/duplicate/rerun**)
- Frontend Vitest & build (`npm test && npm run build`): **4/4 passed**, `tsc -b && vite build` clean (`dist/assets/index-CRV6WEEg.js`, 234.12 kB)
- Live browser end-to-end verification (`http://localhost:5173`): **PASS** (50 network requests inspected, 0 failed, 0 console errors)

## Known Limitations
- Docker CLI is not installed on this host, so `docker compose up` was not run live (all manifests and multi-stage Dockerfiles are committed and ready).
- Dev servers (`:8080` backend, `:5173` frontend) remain running for interactive exploration.
