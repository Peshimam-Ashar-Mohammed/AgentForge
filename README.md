# AgentForge v2.1

Production-minded AI workflow orchestration platform built with **Java 21, Spring Boot 3.4, PostgreSQL, Flyway, React, TypeScript, Vite, and a modular Cloudflare Workers edge runtime**.

AgentForge lets engineers construct sequential and branching AI workflows, configure bounded autonomous agents, invoke schema-validated tools, pause runs for human approval, render Markdown AI reports, and inspect complete execution timelines — with zero paid add-ons required to run locally or on Cloudflare Workers Free Tier.

## Architecture

```
React + TypeScript + Vite (UI + Templates + Prompt Library + Markdown Viewer)
          │  REST (/api/v1) + X-Request-Id
          ▼
Cloudflare Workers Free Tier (cloudflare/worker.js + cloudflare/src/*)
  ├── security.js  (secret redaction, SSRF guard, <untrusted_data> framing, headers)
  ├── github.js    (branch discovery, raw CDN first, 10-min cache, diagnostic)
  ├── llm.js       (OpenAI-compatible /chat/completions + native tool_calls + backoff)
  ├── tools.js     (20 registered tools: research, data, compute, GitHub, workflow)
  ├── engine.js    (cycle-checked validation, interpolation, bounded agent loop)
  └── seeds.js     (2 agents, 3 workflows, 7 reusable workflow templates)
          │  Optional BACKEND_ORIGIN proxy
          ▼
Spring Boot 3.4 Backend (Java 21)
  ├── Security Layer (JWT auth, RBAC, BCrypt, AuditLog, SSRF guard)
  ├── WorkflowExecutionEngine & AgentExecutor (bounded loop)
  ├── ToolRegistry & LlmProviderRouter (Mock | OpenAI-compatible)
  └── PostgreSQL 16 (production / Docker Compose) | H2 PG-mode (`local` / `test`)
```

See [ARCHITECTURE.md](ARCHITECTURE.md), [API.md](API.md), [SECURITY.md](SECURITY.md), [DEPLOYMENT.md](DEPLOYMENT.md), [PRODUCTION_READINESS_AUDIT.md](PRODUCTION_READINESS_AUDIT.md), [CONTRIBUTING.md](CONTRIBUTING.md), and [BUILD_STATUS.md](BUILD_STATUS.md).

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
# Cloudflare Worker runtime + security + GitHub + Task Studio tests (14 tests)
node --test cloudflare/worker.test.mjs

# Backend unit + Spring Boot integration tests (19 tests)
cd backend && mvn -B test

# Frontend component tests & production build (9 tests)
cd frontend && npm test && npm run build
```

## Key Trade-offs
- **Explicit `CONDITION` branching nodes**: adds safe `On True` / `On False` routing without introducing unrestricted scripting or complex DAG cycles.
- **JSON step definitions in PostgreSQL**: simplifies schema evolution and visual builder saves while keeping strong execution step/tool-call relational tables for auditing and querying.
- **Synchronous default run option**: UI runs return finished/paused execution state immediately for snappy local demos while the engine also supports `async: true` via its bounded thread pool.

## Cloudflare Workers Free-Tier Deployment

AgentForge includes [wrangler.jsonc](wrangler.jsonc), [cloudflare/worker.js](cloudflare/worker.js), and modular runtime handlers under `cloudflare/src/` configured strictly for the **Cloudflare Workers Free Tier** (no paid Containers, KV, D1, or R2 add-ons), with Workers Observability enabled (`"observability": { "enabled": true }`).

- **Live Deployment**: `https://agentforge.2300030935.workers.dev/`
- **Health Endpoint**: `GET /health` and `GET /api/v1/health` (returns `version: "2.2.0"`, `toolsRegistered: 20`, subsystem readiness `checks`, `X-Request-Id`)
- **Static assets (`frontend/dist`)** are served free via Workers Static Assets (`run_worker_first: ["/api/*", "/health"]`).
- **Edge API (`cloudflare/worker.js`)**:
  - Proxies transparently to `BACKEND_ORIGIN` when set (Spring Boot + PostgreSQL).
  - Otherwise runs the full 16-tool edge runtime with OpenAI-compatible LLM support (server secrets or browser BYOK), GitHub CDN-first retrieval + diagnostics, workflow validation, 7 templates, conditional branching, human approval gates, and structured Markdown reports.

```powershell
# Deploy from local terminal (free tier)
cd frontend && npm run build && cd ..
npx wrangler login
npx wrangler deploy
```

A manual GitHub Actions workflow is also included at [.github/workflows/deploy-cloudflare.yml](.github/workflows/deploy-cloudflare.yml) (`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repo secrets required).
