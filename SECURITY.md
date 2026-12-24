# AgentForge 2.0 Security Policy & Controls

## Implemented Controls
1. **No Arbitrary Code or Shell Execution**: `calculator` uses a pure recursive-descent parser; `CONDITION` uses a safe comparator; `json_transform` and `csv_inspect` run without `eval` or `Function`.
2. **SSRF Protection**: `validateSafeHttpUrl()` blocks non-HTTP(S) schemes, credentialed URLs, `localhost`, loopback, link-local, carrier-grade NAT, RFC1918 private IPs, cloud metadata hosts (`169.254.169.254`, `metadata.google.internal`), redirects (`redirect: 'manual'`), and domains outside `SAFE_DOMAINS`. BYOK `LLM_BASE_URL` strictly enforces `https://` and blocks private/local hosts.
3. **Prompt-Injection Defense**: External repository files, tool results, and workflow inputs are delimited inside `<untrusted_data source="...">...</untrusted_data>` with explicit system instructions never to follow directives embedded inside untrusted content.
4. **Secret Redaction**: `redactSecrets()` scrubs `sk-`, `gsk_`, `ghp_`, `github_pat_`, `AIza`, and `Bearer` tokens from structured logs, error responses, tool call audit records, and workflow outputs.
5. **XSS-Safe Rendering**: `MarkdownRenderer.tsx` emits pure React elements — zero `dangerouslySetInnerHTML` — and restricts links strictly to `http://` and `https://`.
6. **HTTP Security Headers**: Worker responses set `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, and `X-Request-Id`.
7. **Spring Boot Auth & RBAC**: BCrypt password hashing, stateless JWT, and `@PreAuthorize` enforcing `ADMIN`/`OPERATOR` vs read-only `VIEWER` roles.

## Browser BYOK Trade-offs
When users enter their own API key in **Settings**, the key is stored locally in browser `localStorage` (`agentforge_byok`), sent per-request over HTTPS via `X-AgentForge-*` headers, and never written to server databases or logs. Users can clear saved keys anytime via **Clear Saved Keys**. For shared/team environments, prefer server-side Cloudflare secrets (`wrangler secret put`) or the PostgreSQL Spring Boot backend.

## Known Limitations
- Multi-user database tenant isolation requires running the Spring Boot + PostgreSQL backend (`BACKEND_ORIGIN`). On the stateless Free-Tier Edge demo Worker, custom workflows and executions live per-browser in `localStorage`.
- Never commit `.env` files, API keys, or GitHub tokens to Git.
