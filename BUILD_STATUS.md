# AgentForge Build Status — v2.1.0

## Environment
- Java: 21.0.11 LTS / Maven: 3.9.11
- Node: v24.12.0 / npm: 11.6.2
- Live Cloudflare Worker: `https://agentforge.2300030935.workers.dev` (Cloudflare Free Tier — Static Assets + Workers runtime, zero paid add-ons)
- GitHub Repository: `https://github.com/Peshimam-Ashar-Mohammed/AgentForge`
- LLM API Credentials: **Not configured** in local environment or Cloudflare Worker secrets (`LLM_API_KEY` absent). Real OpenAI-compatible provider path is implemented and tested with mocked HTTP responses; browser-side BYOK is supported in Settings. Live external LLM execution awaits user-supplied credentials.
- Docker: **Not installed** in this local environment (`docker-compose.yml` and Dockerfiles exist; local backend runs via `--spring.profiles.active=local`).

## v2.1.0 Complete Overhaul Upgrades
1. **Security & API Hardening (`cloudflare/src/security.js`, `cloudflare/worker.js`)**:
   - Added 256 KiB payload size limit (`413 Payload Too Large`) and strict JSON parse handling (`400 Bad Request`) via `readJsonBody()`.
   - Added per-IP sliding-window rate limiter (`checkRateLimit`, `429 Retry-After`) on `/run`, `/execute`, and `/settings/test-llm`.
   - Added hardened headers: `Content-Security-Policy`, `Strict-Transport-Security`, `Permissions-Policy`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `X-Request-Id`, and strict `OPTIONS` preflight handler.
   - Upgraded `/health` and `/api/v1/health` with explicit subsystem readiness `checks` (`app`, `llm`, `github`, `backend`, `persistence`) — never reports missing keys or ephemeral storage as PostgreSQL/ready.
2. **Product & UI/UX Polish**:
   - Added React `ErrorBoundary` wrapping `App.tsx`, mobile theme toggle & sign-out, and explicit toast error feedback on demo failures.
   - **OverviewPage**: Honest persistence subtitle (`Edge isolate + browser storage` vs `PostgreSQL backend`), live System Readiness strip, and real derived **Provider Usage** & **Most Used Workflows** analytics.
   - **WorkflowBuilder**: Fixed `dirty` state tracking on `addStep` / `reorderStep` / `removeStep` / `saveAndRun`, added drag-and-drop step reordering, `CONDITION` branch edge labels (`T→` / `F→`), inline **Validate** button (`POST /api/v1/workflows/validate`), **Export JSON**, and clickable `{{variable}}` reference chips.
   - **WorkflowsPage**: Added status filter, **Import JSON** (validated before create) + per-row **Export JSON**, and **Versioned Prompt Library** (`v1`, `v2`, history restore).
   - **ExecutionsPage**: Added search box, real error banner on failed actions (zero swallowed exceptions), **Export Execution JSON**, and side-by-side **Compare AI Outputs** modal.
   - **ToolsPage**: Added search box, category filter pills, `permission` & `timeoutMs` badges, and realistic default args for all 16 tools.
   - **SettingsPage**: Added **System Health & Diagnostics** matrix (all 5 subsystems), `Prompt-injection boundary` indicator, and one-click **Run Live GitHub Diagnostic** button.

## Verified Test Results
- **Cloudflare Worker (`node --test cloudflare/worker.test.mjs`)**: **12/12 passed** (pending live verification after deploy)
- **Frontend (`npm test && npm run build`)**: **9/9 passed**, TypeScript + Vite build clean
- **Spring Boot Backend (`mvn -B test`)**: **19/19 passed** (unchanged since v2.0.0)
- **Live External LLM E2E Test**: **Skipped / Not claimed** — no `LLM_API_KEY` configured locally or in Worker secrets.
