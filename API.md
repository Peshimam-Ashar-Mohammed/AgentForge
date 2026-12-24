# AgentForge 2.0 API Reference

Base URL (production): `https://agentforge.2300030935.workers.dev/api/v1`  
Base URL (local backend): `http://localhost:8080/api/v1`

## Health & Observability
- `GET /health` or `GET /api/v1/health` — secret-free status, version (`2.0.0`), tool count, LLM mode, GitHub auth state, `requestId`.

## Authentication
- `POST /auth/login` — `{ email, password }` → `{ token, user }`
- `POST /auth/register` — `{ email, displayName, password }` → `{ token, user }`
- `GET /auth/me` — returns current authenticated user.

## Workflows, Templates & Validation
- `GET /templates` — lists 7 reusable workflow templates.
- `POST /workflows/validate` — validates steps, duplicate IDs, tool references, max step limit (25), and `CONDITION` cycle/target rules.
- `GET /workflows` | `POST /workflows` | `GET /workflows/:id` | `PUT /workflows/:id` | `DELETE /workflows/:id`
- `POST /workflows/:id/duplicate`
- `POST /workflows/:id/run` — `{ input?, async?, workflow?, agents?, singleStepId? }` (pass `singleStepId` to execute only 1 step without altering the saved workflow).

## Agents & Tools
- `GET /agents` | `POST /agents` | `PUT /agents/:id` | `DELETE /agents/:id`
- `GET /tools` — lists all 16 registered tools with schemas, permissions, and timeouts.
- `GET /tools/:name`
- `POST /tools/:name/execute` — executes a single tool with JSON arguments.

Key GitHub diagnostic call:
```json
POST /api/v1/tools/github_diagnostic/execute
{ "repoUrl": "https://github.com/Peshimam-Ashar-Mohammed/Filza-Interpreter", "sampleFile": "Interpreter.java" }
```

## Executions & Approvals
- `GET /executions?status=...`
- `GET /executions/:id` — returns `{ execution, input, output, report, steps, toolCalls, approvals }`.
- `POST /executions/:id/cancel`
- `POST /executions/:id/rerun`
- `GET /approvals` | `POST /approvals/:id/decide` — `{ approved, note? }`.

## Settings & Diagnostics
- `GET /settings` — non-secret LLM configuration, security controls, and execution defaults.
- `POST /settings/test-llm` — live connectivity check using server secret or `X-AgentForge-*` BYOK headers (never returns key).
- `GET /settings/audit-logs` — latest 100 redacted audit events.
