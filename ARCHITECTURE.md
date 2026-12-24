# AgentForge 2.0 Architecture

## Overview
AgentForge operates in two cohesive modes sharing the exact same React + TypeScript UI and REST contract (`/api/v1/*`):

1. **Cloudflare Workers Free Tier (Production Edge Demo & BYOK Execution)**
   - Entrypoint: `cloudflare/worker.js`
   - Modular runtime under `cloudflare/src/`:
     - `security.js` — SSRF validator, private/local IP blocking, secret redaction, `<untrusted_data>` prompt-injection delimiters, structured JSON logger, security headers.
     - `github.js` — official GitHub REST API + `raw.githubusercontent.com` CDN retrieval, URL parser (`.git`, `/tree/{branch}/{subdir}`, `/blob/{branch}/{path}`), 10-min free `caches.default` edge cache, `>1 MB` `download_url` handling, `github_readme`, `github_pull_requests`, and `github_diagnostic`.
     - `llm.js` — provider-independent OpenAI-compatible `/chat/completions` client with native `tools`/`tool_calls`, exponential backoff + jitter on `429`/`5xx`, BYOK header support, and explicit mock/error semantics.
     - `tools.js` — 16 schema-validated, permission-tagged tools (zero shell or arbitrary code execution).
     - `engine.js` — workflow validator (DFS cycle detection, branch target verification, max 25 steps), variable interpolation, safe condition evaluator, bounded tool-assisted agent loop, and token-deduplicated report generator.
     - `seeds.js` — default agents, 3 demo workflows (incl. `Filza Interpreter — Deep Engineering Audit`), and 7 reusable workflow templates.
   - Static assets served free via **Workers Static Assets** (`run_worker_first: ["/api/*"]`).

2. **Java 21 Spring Boot + PostgreSQL Backend (`backend/`)**
   - Full persistent multi-user server with Spring Security (stateless JWT, BCrypt, `@PreAuthorize` RBAC), Spring Data JPA, Flyway migrations (`V1__init.sql`), and PostgreSQL 16 (or H2 PG-mode for `local`/`test`).
   - Set `BACKEND_ORIGIN` on the Cloudflare Worker to transparently proxy all `/api/*` requests to this backend.

## Data Flow
```
React UI (MarkdownRenderer + AiOutputViewer + WorkflowBuilder + BYOK/edgeStore)
       │  HTTPS /api/v1/* (+ optional X-AgentForge-* BYOK headers)
       ▼
Cloudflare Worker Edge (or Spring Boot proxy via BACKEND_ORIGIN)
 ├── /health & /api/v1/health (secret-free readiness check)
 ├── Workflow Validator (cycles, refs, max 25 steps)
 ├── Execution Engine (bounded loop, retries, approval gates, interpolation)
 ├── Tool Registry (16 safe tools; GitHub CDN + REST + 10-min cache)
 └── LLM Adapter (OpenAI-compatible / Groq / OpenRouter / Gemini / explicit mock)
```

## Key Design Decisions
- **Modular ES modules (`cloudflare/src/`)** replace the monolithic `worker.js` (~2,010 → ~290 lines entrypoint).
- **Honest mock semantics (`COMPLETED_MOCK`)**: never disguises mock runs as completed AI analysis, and never falls back silently when a real provider is configured or fails.
- **Free-tier first**: zero paid Cloudflare products (Containers, R2, Queues, Workers Paid) enabled.
