# AgentForge Build Status — v2.0.0

## Environment
- Java: 21.0.11 LTS
- Maven: 3.9.11
- Node: v24.12.0 / npm: 11.6.2
- Live Cloudflare Worker: `https://agentforge.2300030935.workers.dev` (Cloudflare Free Tier — Static Assets + Workers runtime, zero paid add-ons)
- GitHub Repository: `https://github.com/Peshimam-Ashar-Mohammed/AgentForge`
- LLM API Credentials: **Not configured** in local environment or Cloudflare Worker secrets (`LLM_API_KEY` absent). Real OpenAI-compatible provider path (Groq, OpenAI, OpenRouter, Gemini OpenAI-compat, custom endpoints) is implemented and unit-tested with mocked HTTP responses; browser-side BYOK is supported in Settings. Live end-to-end call against an external LLM awaits user-supplied credentials.
- Docker: **Not installed** in this local environment (`docker-compose.yml` and Dockerfiles exist; local backend runs via `--spring.profiles.active=local`).

## AgentForge 2.0 Upgrades Completed
1. **Modular Edge Runtime (`cloudflare/worker.js` + `cloudflare/src/`)**:
   - Split monolithic 2,010-line Worker into a ~290-line entrypoint plus 6 focused ES modules: `security.js`, `github.js`, `llm.js`, `tools.js`, `engine.js`, and `seeds.js`.
   - Added `GET /health` & `GET /api/v1/health`, `GET /api/v1/templates`, `POST /api/v1/workflows/validate`, `X-Request-Id` correlation headers, security headers, structured JSON logging, and Wrangler `"observability": { "enabled": true }`.
2. **GitHub 404 Root-Cause Fix & Diagnostic Tool (`cloudflare/src/github.js`)**:
   - Enhanced `parseGitHubRef()` for HTTPS URLs, `.git` URLs, `owner/repo`, `/tree/{branch}/{subdir}`, and `/blob/{branch}/{path}`.
   - Discovers actual `defaultBranch` before tree lookups, serves public files via `raw.githubusercontent.com` CDN first (mitigating shared-IP 403 rate limits), adds 10-minute free `caches.default` caching, `>1 MB` `download_url` fallback, single retry on 5xx only, structured 401/403/404/409/422/429 errors, and actionable 404 hints pointing to `github_tree`.
   - Added `github_readme` (checks `README.md`, `ReadMe.txt`, `README.txt`, `README`, `readme.md`), `github_pull_requests`, and `github_diagnostic` tools.
   - Updated **Filza Interpreter — Deep Engineering Audit** workflow to v2 using `github_readme` and discovered `defaultBranch`.
3. **16-Tool Modular Registry (`cloudflare/src/tools.js`)**:
   - `github_repo`, `github_tree`, `github_file`, `github_readme`, `github_commits`, `github_pull_requests`, `github_diagnostic`, `calculator`, `datetime`, `http_get`, `url_validate`, `text_json`, `text_diff`, `csv_inspect`, `json_transform`, `workflow_log`.
   - Every tool declares permission metadata and timeouts; zero arbitrary shell or code execution.
4. **Workflow Validation & Security Hardening (`cloudflare/src/engine.js`, `cloudflare/src/security.js`)**:
   - Added `validateWorkflowDefinition()` with DFS forward-only cycle detection, unknown tool/target checks, empty prompt checks, and `MAX_WORKFLOW_STEPS = 25`.
   - Secret redaction (`sk-`, `gsk_`, `ghp_`, `github_pat_`, `AIza`, `Bearer`) on persisted inputs, outputs, errors, and logs.
   - `<untrusted_data>` prompt-injection boundary wrapping external repository/HTTP/tool content.
   - Strict no-silent-fallback policy and honest `COMPLETED_MOCK` (`MOCK RUN`) semantics.
5. **Frontend Platform Upgrades**:
   - Added sub-tabs in `WorkflowsPage.tsx`: `Workflows`, `Templates (7)`, and `Prompt Library` (full CRUD + copy + 3 default prompts).
   - Added unsaved-changes protection (`dirty` badge + `beforeunload` + close confirmation) and `History` version snapshots (max 12, with `Restore`) in `WorkflowBuilder.tsx`.
   - Updated `OverviewPage.tsx` metrics to compute real Success / Failure Rate % and counts from persisted executions.
   - Preserved `AiOutputViewer.tsx` (XSS-safe Markdown rendering, Copy, `.md`/`.txt` export, Raw JSON toggle, Expand/Collapse), single-step execution (`Run Step Only`), and Run mutex guard.
6. **Documentation Suite**:
   - Added `PRODUCTION_READINESS_AUDIT.md`, `ARCHITECTURE.md`, `DEPLOYMENT.md`, `SECURITY.md`, `API.md`, and `CONTRIBUTING.md`.

## Verified Test Results
- **Cloudflare Worker (`node --test cloudflare/worker.test.mjs`)**: **10/10 passed** (496 ms)
- **Live GitHub Integration (`Filza-Interpreter` via `execTool`)**:
  - `github_diagnostic`: `healthy: true`, `defaultBranch: main`, `tree: 8 entries`, `ReadMe.txt: 12,509 chars`, `Interpreter.java: 47,748 chars`
  - `Main.java`: `726 chars`; `Value.java`: `82 chars`
- **Spring Boot Backend (`mvn -B test`)**: **19/19 passed**
- **Frontend (`npm test && npm run build`)**: **9/9 passed**, TypeScript + Vite build clean (`dist/assets/index-DdUei5XL.js`, 273.80 kB)
- **Real Live LLM E2E Test**: **Skipped / Not claimed** — no `LLM_API_KEY` is configured locally or as a Worker secret.

## Remaining Limitations & Next Steps
- **Edge Persistence**: Without `BACKEND_ORIGIN`, Cloudflare Worker runs strictly on the Free Tier with per-isolate memory + browser `localStorage` fallback (`edgeStore.ts`). For durable multi-user PostgreSQL persistence, deploy `backend/` separately and configure `BACKEND_ORIGIN` on the Worker.
- **Server-Side Real LLM Secrets (optional, Free Tier)**:
  ```powershell
  npx wrangler secret put LLM_API_KEY
  npx wrangler secret put LLM_BASE_URL   # e.g. https://api.groq.com/openai/v1
  npx wrangler secret put LLM_MODEL      # e.g. openai/gpt-oss-120b
  npx wrangler secret put GITHUB_TOKEN   # optional, higher GitHub API rate limits
  ```
- **Browser BYOK**: Users can alternatively enter their own API key in **Settings** (never logged or sent to unrelated hosts).
