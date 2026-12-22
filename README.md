# AgentForge

Production-minded AI workflow orchestration platform built with **Java 21, Spring Boot 3.4, PostgreSQL, Flyway, React, TypeScript, and Vite**.

AgentForge lets engineers construct sequential AI workflows, configure bounded autonomous agents, invoke schema-validated tools, pause runs for human approval, and inspect complete execution timelines — with zero external API keys required to launch locally.

## Architecture

```
React + TypeScript + Vite (UI)
          │  REST + JWT (/api/v1)
          ▼
Spring Boot 3.4 Backend (Java 21)
 ├── Security Layer (JWT auth, RBAC, BCrypt, AuditLog, SSRF guard)
 ├── WorkflowExecutionEngine (sequential steps, retries, template interpolation, pause/resume)
 ├── AgentExecutor (bounded loop: maxSteps, timeout, maxRetries, tokenBudget, loop detection)
 ├── ToolRegistry (calculator, datetime, http_get, github_repo, text_json, workflow_log)
 └── LlmProviderRouter (MockLlmProvider | OpenAiCompatibleLlmProvider)
          │  Spring Data JPA + Flyway
          ▼
PostgreSQL 16 (production / Docker Compose) | H2 PG-mode (`local` / `test` profiles)
```

## Quick Start

### Option A: Docker Compose (PostgreSQL + Backend + Frontend)
```bash
cp .env.example .env
docker compose up --build
```
- UI: `http://localhost:3000`
- Backend API: `http://localhost:8080/api/v1`

### Option B: Zero-Dependency Local Run (No Docker / PostgreSQL needed)
**Terminal 1 — Backend (`local` profile uses H2 in PostgreSQL mode with the same Flyway migrations):**
```bash
cd backend
mvn spring-boot:run -Dspring-boot.run.profiles=local
```

**Terminal 2 — Frontend:**
```bash
cd frontend
npm install
npm run dev
```
- UI: `http://localhost:5173`

### Default Local Credentials
- Email: `admin@agentforge.local`
- Password: `AgentForge!2026`
- Override via `AGENTFORGE_ADMIN_EMAIL` and `AGENTFORGE_ADMIN_PASSWORD`.

## LLM Configuration

By default (`AGENTFORGE_LLM_PROVIDER=auto`), AgentForge uses its deterministic **`mock` provider** whenever `AGENTFORGE_LLM_API_KEY` is unset. To connect any OpenAI-compatible API:

```bash
export AGENTFORGE_LLM_BASE_URL=https://api.openai.com/v1
export AGENTFORGE_LLM_API_KEY=your-api-key
export AGENTFORGE_LLM_MODEL=gpt-4o-mini
```

API keys are never returned by backend endpoints or written to logs.

## Seeded Demonstration Workflows

1. **Research my GitHub repository and generate a project report**
   - Fetches metadata via the official GitHub REST API (`github_repo` tool, optional `GITHUB_TOKEN`, deterministic fallback when offline)
   - Records UTC provenance (`datetime` tool)
   - Runs a bounded `Repository Analyst` agent review loop
   - Synthesizes an executive summary via the configured LLM provider
   - Validates and persists a structured JSON report (with **JSON copy** & **Markdown download** export)
   - Emits a structured completion log (`workflow_log`)
2. **Production Change Gate (Human Approval)**
   - Calculates deployment budget via safe recursive-descent `calculator` tool
   - Pauses at `AWAITING_APPROVAL` with an **Action Payload Preview** until an operator approves or rejects in the UI
3. **Conditional Triage Router (Branching)**
   - Evaluates a safe comparator condition (`{{input.stars}} >= 1000`, zero `eval`) and routes to either the high-priority or standard branch, marking skipped steps explicitly

## Screenshots

| Executions Timeline & Tool Audit | Settings, Security Controls & Audit Trail |
| --- | --- |
| ![Executions](docs/screenshots/executions-approval.png) | ![Settings](docs/screenshots/settings-audit.png) |

## Security Controls

- **RBAC enforcement**: `@PreAuthorize` restricts workflow/agent mutations, executions, re-runs, cancellations, approval decisions, and audit log reads to `ADMIN`/`OPERATOR`; `VIEWER` accounts are read-only.
- **No arbitrary code/shell execution**: `calculator` uses a pure recursive-descent math parser (no `ScriptEngine`/`eval`), and `CONDITION` uses a safe comparison evaluator.
- **SSRF protection**: `http_get` enforces `AGENTFORGE_ALLOWED_HTTP_DOMAINS`, rejects redirects, localhost, private/link-local/metadata IP ranges, and credentialed URLs.
- **Bounded agent loops**: enforces `maxSteps`, `maxDurationSeconds`, `maxRetries`, `tokenBudget`, loop detection, tool allowlists, and cancellation.
- **Audit trail**: logins, CRUD operations, workflow runs, approvals, and cancellations are persisted in `audit_log`.

## Running Tests

```bash
# Backend unit + Spring Boot integration tests (17 tests)
cd backend && mvn -B test

# Frontend component tests & production build (4 tests)
cd frontend && npm test && npm run build
```

## Key Trade-offs
- **Explicit `CONDITION` branching nodes**: adds safe `On True` / `On False` routing without introducing unrestricted scripting or complex DAG cycles.
- **JSON step definitions in PostgreSQL**: simplifies schema evolution and visual builder saves while keeping strong execution step/tool-call relational tables for auditing and querying.
- **Synchronous default run option**: UI runs return finished/paused execution state immediately for snappy local demos while the engine also supports `async: true` via its bounded thread pool.

## Cloudflare Workers Free-Tier Deployment

AgentForge includes [wrangler.jsonc](wrangler.jsonc) and [cloudflare/worker.js](cloudflare/worker.js) configured strictly for the **Cloudflare Workers Free Tier** (no paid Containers, KV, D1, or R2 add-ons):

- **Static assets (`frontend/dist`)** are served free via Workers Static Assets (`run_worker_first: ["/api/*"]`, so page/asset requests bypass the Worker script).
- **Edge API adapter (`cloudflare/worker.js`)** handles `/api/v1/*`:
  - If `BACKEND_ORIGIN` is configured (secret/env var pointing to a deployed Java 21 Spring Boot + PostgreSQL server), requests transparently proxy to the real backend.
  - Otherwise, it runs a lightweight, free-tier in-memory demo API (safe math parser, live GitHub API with fallback, conditional branching, human approval gates, and structured reports).

```powershell
# Deploy from local terminal (free tier)
cd frontend && npm run build && cd ..
npx wrangler login
npx wrangler deploy
```

A manual GitHub Actions workflow is also included at [.github/workflows/deploy-cloudflare.yml](.github/workflows/deploy-cloudflare.yml) (`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repo secrets required).
