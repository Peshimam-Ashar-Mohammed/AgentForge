# AgentForge 2.0 Deployment Guide

## 1. Cloudflare Workers (Free Tier — Current Production)
Production URL: `https://agentforge.2300030935.workers.dev/`

Configuration: `wrangler.jsonc`
- `name`: `agentforge`
- `main`: `cloudflare/worker.js`
- `observability.enabled`: `true` (free Workers Logs & Traces)
- `assets`: `frontend/dist`, `not_found_handling: "single-page-application"`, `run_worker_first: ["/api/*"]`

### Auto-Deploy via GitHub
Pushing to `main` triggers Cloudflare Workers Builds automatically:
- Build command: `cd frontend && npm ci && npm run build`
- Deploy command: `npx wrangler deploy`

### Manual Deploy via CLI
```powershell
cd frontend && npm ci && npm run build && cd ..
npx wrangler login
npx wrangler deploy
```

### Optional Server-Side Secrets (Zero Frontend Exposure)
```powershell
npx wrangler secret put LLM_API_KEY
npx wrangler secret put LLM_BASE_URL      # e.g. https://api.groq.com/openai/v1
npx wrangler secret put LLM_MODEL         # e.g. llama-3.1-8b-instant
npx wrangler secret put GITHUB_TOKEN      # read-only public_repo (5,000 req/hr)
npx wrangler secret put BACKEND_ORIGIN    # optional: https://your-spring-boot-host
```

## 2. Java 21 Spring Boot + PostgreSQL (Docker Compose)
```bash
cp .env.example .env
docker compose up --build
```
- UI: `http://localhost:3000`
- Backend: `http://localhost:8080/api/v1`
- Health check: `http://localhost:8080/actuator/health`

## 3. Zero-Dependency Local Development
```powershell
# Backend (H2 PostgreSQL compatibility mode + same Flyway migrations)
cd backend && mvn spring-boot:run -Dspring-boot.run.profiles=local

# Frontend
cd frontend && npm install && npm run dev
```

## 4. Verification
```powershell
curl https://agentforge.2300030935.workers.dev/health
```
Expect HTTP `200`, `"status": "ok"`, `"version": "2.0.0"`, and `"toolsRegistered": 16`.
