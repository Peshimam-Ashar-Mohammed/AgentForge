# AgentForge Build Status — v2.2.0

## Environment
- Java: 21.0.11 LTS / Maven: 3.9.11
- Node: v24.12.0 / npm: 11.6.2
- Live Cloudflare Worker: `https://agentforge.2300030935.workers.dev` (Cloudflare Free Tier — zero paid add-ons)
- GitHub Repository: `https://github.com/Peshimam-Ashar-Mohammed/AgentForge`
- LLM API Credentials: **Not configured** locally or in Worker secrets (`LLM_API_KEY` absent). OpenAI-compatible provider path is fully implemented and unit-tested with mocked HTTP responses; browser BYOK supported in **Settings**.

## v2.2.0 — Autonomous AI Task Studio & General-Purpose Tools
1. **AI Task Studio (`TaskStudioPage.tsx` + `POST /api/v1/tasks/run`)**:
   - Execute **any custom plain-English task** directly without wiring workflows manually.
   - Optional attached context (CSV, JSON, code, logs, notes), agent profile picker, `maxSteps` slider (1–10), granular per-run tool allowlist chips (`All`, `Non-GitHub`, `None (LLM only)`), 6 diverse quick-start examples, live `AiOutputViewer` Markdown report rendering, tool-call pills, **Inspect full trace**, and 1-click **Save as Reusable Workflow**.
2. **4 New Safe General-Purpose Tools (`cloudflare/src/tools.js` — 20 total tools)**:
   - `web_research`: Zero-key real-time research via official Wikipedia & Hacker News Algolia REST APIs.
   - `regex_extract`: Safe entity extraction (`emails`, `urls`, `numbers`, `dates`, `ipv4`, `custom`) with ReDoS nested-quantifier guard.
   - `unit_convert`: Pure deterministic conversion across data, time, temperature, distance, and mass.
   - `markdown_table`: Converts JSON arrays or CSV text into pipe-escaped GFM tables.
3. **General Autonomous Agent & Engine Improvements (`seeds.js`, `engine.js`)**:
   - Added `General Autonomous Agent` authorized for all 20 tools as default agent.
   - Bumped per-iteration completion cap (`1400 → 2400` tokens) for thorough outputs.
   - Added final tool-free synthesis turn when `maxSteps` is hit so gathered evidence is never discarded.
   - Added `en.wikipedia.org` and `hn.algolia.com` to `SAFE_DOMAINS`.

## Verified Test Results
- **Cloudflare Worker (`node --test cloudflare/worker.test.mjs`)**: **14/14 passed**
- **Frontend (`npm test && npm run build`)**: **9/9 passed**, TypeScript + Vite build clean
- **Spring Boot Backend (`mvn -B test`)**: **19/19 passed** (unchanged since v2.0.0)
- **Live External LLM E2E Test**: **Skipped / Not claimed** — no `LLM_API_KEY` configured in local env or Worker secrets.
