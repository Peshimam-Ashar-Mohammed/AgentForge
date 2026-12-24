# Contributing to AgentForge

## Development Setup
1. **Frontend**: `cd frontend && npm ci && npm run dev`
2. **Cloudflare Worker tests**: `node --test cloudflare/worker.test.mjs`
3. **Spring Boot backend**: `cd backend && mvn -B test`

## Before Opening a PR
- Never commit `.env`, tokens, API keys, or `*.tsbuildinfo`.
- Run all three test suites:
  - `node --test cloudflare/worker.test.mjs`
  - `cd backend && mvn -B test`
  - `cd frontend && npm test && npm run build`
- Do not add arbitrary shell/code execution tools or weaken SSRF/redaction guards.
- Keep `cloudflare/src/` modules small and independently testable.
