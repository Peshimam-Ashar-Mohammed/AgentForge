// AgentForge 2.0 Cloudflare Worker (Free Tier)
// Clean modular entrypoint: routes static assets free via Workers Static Assets
// and /api/* through modular security, GitHub, tools, LLM, and workflow engine modules.
import { continueLoop, evalCondition, interpolate, interpolateObj, runWorkflow, validateWorkflowDefinition } from './src/engine.js';
import { callOpenAiCompatible, resolveLlmConfig, withByokEnv } from './src/llm.js';
import { checkRateLimit, logStructured, MAX_REQUEST_BODY_BYTES, redactSecrets, SAFE_DOMAINS, securityHeaders } from './src/security.js';
import { createSeedState, WORKFLOW_TEMPLATES } from './src/seeds.js';
import { evalMath, execTool, TOOLS } from './src/tools.js';

// Re-export core helpers for unit testing
export { TOOLS, resolveLlmConfig, interpolate, interpolateObj, evalMath, evalCondition, execTool, runWorkflow, validateWorkflowDefinition };

let _state = null;
function getState() {
  if (!_state) _state = createSeedState();
  return _state;
}

function uid() {
  return crypto.randomUUID();
}

function nowIso() {
  return new Date().toISOString();
}

function jsonResp(data, status = 200, requestId = '', extraHeaders = {}) {
  return new Response(redactSecrets(JSON.stringify(data)), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...securityHeaders(requestId),
      ...extraHeaders,
    },
  });
}

async function readJsonBody(request, maxBytes = MAX_REQUEST_BODY_BYTES) {
  const lenHeader = Number(request.headers.get('content-length') || 0);
  if (lenHeader > maxBytes) {
    const err = new Error(`Request payload exceeds limit (${maxBytes} bytes).`);
    err.status = 413;
    throw err;
  }
  const text = await request.text();
  if (!text) return {};
  if (text.length > maxBytes) {
    const err = new Error(`Request payload exceeds limit (${maxBytes} bytes).`);
    err.status = 413;
    throw err;
  }
  try {
    return JSON.parse(text);
  } catch {
    const err = new Error('Malformed JSON request body.');
    err.status = 400;
    throw err;
  }
}

function buildHealthPayload(env, requestId) {
  const llmCfg = resolveLlmConfig(env);
  const ghAuth = Boolean(env.GITHUB_TOKEN && String(env.GITHUB_TOKEN).trim());
  const proxied = Boolean(env.BACKEND_ORIGIN && String(env.BACKEND_ORIGIN).trim());
  const llmStatus = llmCfg.mode === 'error' ? 'misconfigured' : llmCfg.isMock ? 'mock' : 'ready';
  return {
    status: llmCfg.mode === 'error' ? 'degraded' : 'ok',
    service: 'agentforge',
    version: '2.2.0',
    runtime: proxied ? 'cloudflare-proxy-to-backend' : 'cloudflare-workers-free',
    timestamp: nowIso(),
    requestId,
    toolsRegistered: TOOLS.length,
    llmMode: llmCfg.mode,
    llmProvider: llmCfg.providerName,
    githubAuthenticated: ghAuth,
    backendProxied: proxied,
    checks: {
      app: { status: 'ok', detail: 'Worker isolate responding' },
      llm: {
        status: llmStatus,
        provider: llmCfg.providerName,
        model: llmCfg.model,
        detail: llmStatus === 'ready'
          ? 'API key configured (hidden)'
          : llmStatus === 'misconfigured'
            ? llmCfg.error || 'Provider misconfigured'
            : 'No server LLM_API_KEY configured (mock mode or browser BYOK)',
      },
      github: {
        status: ghAuth ? 'authenticated' : 'public_only',
        detail: ghAuth
          ? 'GITHUB_TOKEN configured (5,000 req/hr REST limit)'
          : 'Unauthenticated public access (raw CDN first; 60 req/hr REST limit)',
      },
      backend: {
        status: proxied ? 'configured' : 'not_configured',
        detail: proxied ? 'Proxying /api/* to BACKEND_ORIGIN' : 'Running standalone on Cloudflare Workers Free Tier',
      },
      persistence: {
        status: proxied ? 'external_postgres' : 'ephemeral_edge',
        detail: proxied
          ? 'Spring Boot + PostgreSQL persistence via BACKEND_ORIGIN'
          : 'Per-isolate memory + browser localStorage (no D1/KV/Postgres attached)',
      },
    },
  };
}

function buildDetail(state, exec) {
  return {
    execution: exec,
    input: JSON.parse(exec.inputJson || 'null'),
    output: JSON.parse(exec.outputJson || 'null'),
    report: exec.reportJson ? JSON.parse(exec.reportJson) : null,
    steps: state.steps[exec.id] || [],
    toolCalls: state.toolCalls[exec.id] || [],
    approvals: state.approvals.filter((a) => a.executionId === exec.id),
  };
}

export default {
  async fetch(request, env = {}) {
    const requestId = request.headers.get('X-Request-Id') || crypto.randomUUID().slice(0, 12);
    const url = new URL(request.url);
    const startedMs = Date.now();

    // Optional transparent proxy to Java 21 Spring Boot + PostgreSQL backend
    if (url.pathname.startsWith('/api/') && env.BACKEND_ORIGIN) {
      const target = `${String(env.BACKEND_ORIGIN).replace(/\/+$/, '')}${url.pathname}${url.search}`;
      return fetch(new Request(target, request));
    }

    // Strict same-origin preflight response
    if (request.method === 'OPTIONS' && url.pathname.startsWith('/api/')) {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Request-Id, X-AgentForge-LLM-Api-Key, X-AgentForge-LLM-Base-Url, X-AgentForge-LLM-Model, X-AgentForge-LLM-Provider, X-AgentForge-GitHub-Token',
          'Access-Control-Max-Age': '600',
          ...securityHeaders(requestId),
        },
      });
    }

    // Secret-free health & subsystem readiness endpoint (works on /health and /api/v1/health)
    if (url.pathname === '/health' || url.pathname === '/api/v1/health') {
      const payload = buildHealthPayload(env, requestId);
      return jsonResp(payload, 200, requestId);
    }

    if (!url.pathname.startsWith('/api/v1/')) {
      return env.ASSETS.fetch(request);
    }

    const path = url.pathname.slice('/api/v1'.length);
    const method = request.method;
    const state = getState();

    let effectiveEnv;
    try {
      effectiveEnv = withByokEnv(request, env);
    } catch (e) {
      logStructured('warn', 'invalid_byok_url', { requestId, path, error: e.message });
      return jsonResp({ message: String(e.message || e), requestId }, 400, requestId);
    }
    const llmCfg = resolveLlmConfig(effectiveEnv);

    try {
      // Lightweight per-IP rate guard on expensive execution endpoints
      if (method === 'POST' && (path.endsWith('/run') || path === '/tasks/run' || path.endsWith('/execute') || path === '/settings/test-llm')) {
        const clientIp = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'local';
        const rl = checkRateLimit(`${clientIp}:${path.includes('/tools/') ? 'tool' : path === '/settings/test-llm' ? 'test' : 'run'}`, 30, 60_000);
        if (!rl.allowed) {
          logStructured('warn', 'rate_limited', { requestId, path, retryAfterSec: rl.retryAfterSec });
          return jsonResp(
            { message: `Rate limit exceeded. Try again in ${rl.retryAfterSec}s.`, requestId },
            429,
            requestId,
            { 'Retry-After': String(rl.retryAfterSec) }
          );
        }
      }

      // Auth (stateless demo session on edge; use BACKEND_ORIGIN for multi-user JWT + PostgreSQL)
      if (path === '/auth/login' && method === 'POST') {
        const body = await readJsonBody(request);
        const email = String(body.email || '').trim().toLowerCase();
        if (!email || !email.includes('@')) {
          return jsonResp({ message: 'Valid email address is required.' }, 400, requestId);
        }
        const user = { id: 'edge-admin', email, displayName: email.split('@')[0] === 'admin' ? 'Admin Engineer' : email.split('@')[0], role: 'ADMIN' };
        state.auditLogs.unshift({ id: uid(), actor: user.email, action: 'LOGIN', resourceType: 'USER', resourceId: user.id, detailsJson: '{}', createdAt: nowIso() });
        return jsonResp({ token: 'edge-session-token', user }, 200, requestId);
      }
      if (path === '/auth/register' && method === 'POST') {
        const body = await readJsonBody(request);
        if (!body.email || !body.password || String(body.password).length < 8) {
          return jsonResp({ message: 'Valid email and password (min 8 chars) required.' }, 400, requestId);
        }
        const user = { id: uid(), email: body.email, displayName: body.displayName || 'Operator', role: 'OPERATOR' };
        return jsonResp({ token: 'edge-session-token', user }, 200, requestId);
      }
      if (path === '/auth/me') {
        return jsonResp({ id: 'edge-admin', email: 'admin@agentforge.local', displayName: 'Admin Engineer', role: 'ADMIN' }, 200, requestId);
      }

      // Overview
      if (path === '/overview') {
        const completed = state.executions.filter((e) => e.status === 'COMPLETED' || e.status === 'COMPLETED_MOCK').length;
        const failed = state.executions.filter((e) => e.status === 'FAILED').length;
        const running = state.executions.filter((e) => e.status === 'RUNNING').length;
        const totalTokens = state.executions.reduce((s, e) => s + (e.totalTokens || 0), 0);
        const avgDur = state.executions.length ? Math.round(state.executions.reduce((s, e) => s + (e.totalDurationMs || 0), 0) / state.executions.length) : 0;
        return jsonResp({
          workflowCount: state.workflows.length,
          agentCount: state.agents.length,
          toolCount: TOOLS.length,
          executionCount: state.executions.length,
          completedExecutions: completed,
          failedExecutions: failed,
          runningExecutions: running,
          pendingApprovals: state.approvals.filter((a) => a.status === 'PENDING').length,
          totalTokensUsed: totalTokens,
          avgDurationMs: avgDur,
          activeLlmProvider: llmCfg.providerName,
          activeLlmModel: llmCfg.model,
          mockMode: llmCfg.isMock,
          llmError: llmCfg.error || null,
          demoWorkflowId: state.workflows.find((w) => w.demo)?.id || state.workflows[0]?.id || null,
          recentExecutions: state.executions.slice(0, 8),
        }, 200, requestId);
      }

      // Autonomous AI Task Studio — run ANY plain-English task with dynamic tool selection
      if (path === '/tasks/run' && method === 'POST') {
        const body = await readJsonBody(request);
        const prompt = String(body.prompt || '').trim();
        if (!prompt) {
          return jsonResp({ message: 'Task prompt is required.', requestId }, 400, requestId);
        }
        if (prompt.length > 12_000) {
          return jsonResp({ message: 'Task prompt exceeds 12,000 character limit.', requestId }, 400, requestId);
        }
        const rawContext = body.context !== undefined ? String(body.context) : '';
        const selectedAgentId = body.agentId || state.agents[0]?.id || 'agent-general-autonomous';
        const baseAgent = state.agents.find((a) => a.id === selectedAgentId) || state.agents[0];
        if (Array.isArray(body.allowedTools) && body.allowedTools.length > 0) {
          // Validate requested tools exist in registry
          const validNames = new Set(TOOLS.map((t) => t.name));
          const filtered = body.allowedTools.filter((n) => validNames.has(n));
          if (filtered.length === 0) {
            return jsonResp({ message: 'At least one valid tool must be selected.', requestId }, 400, requestId);
          }
          body.allowedTools = filtered;
        }
        const maxSteps = Math.max(1, Math.min(10, Number(body.maxSteps || baseAgent?.maxSteps || 6)));
        const tempAgentId = `task-agent-${uid().slice(0, 8)}`;
        const taskAgent = {
          ...(baseAgent || {
            name: 'General Autonomous Agent',
            systemPrompt: 'Solve any requested task thoroughly using permitted tools when helpful and clean Markdown output.',
            modelName: 'auto',
            maxDurationSeconds: 90,
            maxRetries: 1,
            tokenBudget: 16000,
          }),
          id: tempAgentId,
          maxSteps,
          allowedTools: Array.isArray(body.allowedTools) && body.allowedTools.length > 0
            ? body.allowedTools
            : (baseAgent?.allowedTools || TOOLS.map((t) => t.name)),
          active: true,
        };
        const title = String(body.title || prompt.replace(/\s+/g, ' ').slice(0, 56)).trim() || 'Custom AI Task';
        const taskWf = {
          id: `task-${uid().slice(0, 8)}`,
          name: title,
          description: prompt.slice(0, 200),
          triggerType: 'MANUAL',
          steps: [
            {
              id: 'task_step_1',
              name: 'Execute Custom AI Task',
              type: 'AGENT_TASK',
              agentId: tempAgentId,
              prompt,
              config: {},
              maxRetries: 0,
              requireApproval: false,
            },
          ],
        };
        // Temporarily attach scoped task agent without polluting permanent agent list
        state.agents.push(taskAgent);
        let exec;
        try {
          const inputPayload = rawContext.trim()
            ? { task: prompt, context: rawContext.trim() }
            : { task: prompt };
          exec = await runWorkflow(state, taskWf, inputPayload, 'admin@agentforge.local', effectiveEnv);
        } finally {
          state.agents = state.agents.filter((a) => a.id !== tempAgentId);
        }
        logStructured('info', 'task_executed', {
          requestId,
          executionId: exec.id,
          status: exec.status,
          provider: exec.llmProvider,
          model: exec.llmModel,
          durationMs: exec.totalDurationMs,
          totalTokens: exec.totalTokens,
        });
        return jsonResp({ ...exec, _detail: buildDetail(state, exec) }, 200, requestId);
      }

      // Workflow templates
      if (path === '/templates' && method === 'GET') {
        return jsonResp(WORKFLOW_TEMPLATES, 200, requestId);
      }

      // Workflow validation
      if (path === '/workflows/validate' && method === 'POST') {
        const body = await readJsonBody(request);
        return jsonResp(validateWorkflowDefinition(body), 200, requestId);
      }

      // Workflows CRUD & execution
      if (path === '/workflows' && method === 'GET') return jsonResp(state.workflows, 200, requestId);
      if (path === '/workflows' && method === 'POST') {
        const body = await readJsonBody(request);
        const check = validateWorkflowDefinition(body);
        if (!check.valid) return jsonResp({ message: check.errors.join(' '), errors: check.errors }, 400, requestId);
        const wf = { ...body, id: body.id || uid(), version: 1, demo: false, createdBy: 'admin@agentforge.local', createdAt: nowIso(), updatedAt: nowIso() };
        state.workflows = state.workflows.filter((w) => w.id !== wf.id);
        state.workflows.unshift(wf);
        state.auditLogs.unshift({ id: uid(), actor: 'admin@agentforge.local', action: 'WORKFLOW_CREATED', resourceType: 'WORKFLOW', resourceId: wf.id, detailsJson: JSON.stringify({ name: wf.name }), createdAt: nowIso() });
        return jsonResp(wf, 200, requestId);
      }

      const wfMatch = path.match(/^\/workflows\/([^/]+)(\/duplicate|\/run)?$/);
      if (wfMatch) {
        const [, id, sub] = wfMatch;
        let wf = state.workflows.find((w) => w.id === id);
        if (!sub && method === 'GET') return wf ? jsonResp(wf, 200, requestId) : jsonResp({ message: 'Workflow not found' }, 404, requestId);
        if (!sub && method === 'PUT') {
          const body = await readJsonBody(request);
          const check = validateWorkflowDefinition(body);
          if (!check.valid) return jsonResp({ message: check.errors.join(' '), errors: check.errors }, 400, requestId);
          if (wf) Object.assign(wf, body, { id, version: wf.version + 1, updatedAt: nowIso() });
          else {
            wf = { ...body, id, version: (body.version || 0) + 1, demo: Boolean(body.demo), createdBy: body.createdBy || 'admin@agentforge.local', createdAt: body.createdAt || nowIso(), updatedAt: nowIso() };
            state.workflows.unshift(wf);
          }
          state.auditLogs.unshift({ id: uid(), actor: 'admin@agentforge.local', action: 'WORKFLOW_UPDATED', resourceType: 'WORKFLOW', resourceId: wf.id, detailsJson: JSON.stringify({ name: wf.name, version: wf.version }), createdAt: nowIso() });
          return jsonResp(wf, 200, requestId);
        }
        if (!sub && method === 'DELETE') {
          state.workflows = state.workflows.filter((w) => w.id !== id);
          return jsonResp({ deleted: true, id }, 200, requestId);
        }
        if (sub === '/duplicate' && method === 'POST') {
          const body = await readJsonBody(request);
          const source = wf || body.workflow;
          if (!source) return jsonResp({ message: 'Workflow not found' }, 404, requestId);
          const copy = { ...JSON.parse(JSON.stringify(source)), id: uid(), name: `${source.name} (Copy)`, demo: false, status: 'DRAFT', version: 1, createdAt: nowIso(), updatedAt: nowIso() };
          state.workflows.unshift(copy);
          return jsonResp(copy, 200, requestId);
        }
        if (sub === '/run' && method === 'POST') {
          const body = await readJsonBody(request);
          let runTarget = wf;
          if (!runTarget && body.workflow && Array.isArray(body.workflow.steps)) {
            runTarget = { ...body.workflow, id };
            if (!body.singleStepId) state.workflows.unshift(runTarget);
          }
          if (!runTarget) return jsonResp({ message: 'Workflow not found. Please save the workflow and try again.' }, 404, requestId);
          const check = validateWorkflowDefinition(runTarget);
          if (!check.valid && !body.singleStepId) {
            return jsonResp({ message: check.errors.join(' '), errors: check.errors }, 400, requestId);
          }
          if (body.singleStepId) {
            const match = runTarget.steps.find((s) => s.id === body.singleStepId);
            if (!match) return jsonResp({ message: `Step '${body.singleStepId}' not found.` }, 404, requestId);
            runTarget = { ...runTarget, name: `${runTarget.name} — Step: ${match.name}`, steps: [match] };
          }
          if (Array.isArray(body.agents)) {
            for (const ag of body.agents) {
              if (ag?.id && !state.agents.some((e) => e.id === ag.id)) state.agents.push(ag);
            }
          }
          const input = body.input && Object.keys(body.input).length ? body.input : (runTarget.defaultInput || {});
          const exec = await runWorkflow(state, runTarget, input, 'admin@agentforge.local', effectiveEnv);
          logStructured('info', 'workflow_executed', {
            requestId,
            executionId: exec.id,
            workflowId: id,
            status: exec.status,
            provider: exec.llmProvider,
            durationMs: exec.totalDurationMs,
            totalTokens: exec.totalTokens,
          });
          return jsonResp({ ...exec, _detail: buildDetail(state, exec) }, 200, requestId);
        }
      }

      // Agents CRUD
      if (path === '/agents' && method === 'GET') return jsonResp(state.agents, 200, requestId);
      if (path === '/agents' && method === 'POST') {
        const body = await readJsonBody(request);
        const ag = { ...body, id: body.id || uid(), createdBy: 'admin@agentforge.local', createdAt: nowIso(), updatedAt: nowIso() };
        state.agents = state.agents.filter((a) => a.id !== ag.id);
        state.agents.unshift(ag);
        return jsonResp(ag, 200, requestId);
      }
      const agMatch = path.match(/^\/agents\/([^/]+)$/);
      if (agMatch) {
        const id = agMatch[1];
        let ag = state.agents.find((a) => a.id === id);
        if (method === 'PUT') {
          const body = await readJsonBody(request);
          if (ag) Object.assign(ag, body, { id, updatedAt: nowIso() });
          else {
            ag = { ...body, id, createdBy: body.createdBy || 'admin@agentforge.local', createdAt: body.createdAt || nowIso(), updatedAt: nowIso() };
            state.agents.unshift(ag);
          }
          return jsonResp(ag, 200, requestId);
        }
        if (method === 'DELETE') {
          state.agents = state.agents.filter((a) => a.id !== id);
          return jsonResp({ deleted: true, id }, 200, requestId);
        }
      }

      // Tools
      if (path === '/tools' && method === 'GET') return jsonResp(TOOLS, 200, requestId);
      const toolMatch = path.match(/^\/tools\/([^/]+)(\/execute)?$/);
      if (toolMatch) {
        const [, name, sub] = toolMatch;
        if (!sub && method === 'GET') {
          const t = TOOLS.find((x) => x.name === name);
          return t ? jsonResp(t, 200, requestId) : jsonResp({ message: 'Unknown tool' }, 404, requestId);
        }
        if (sub === '/execute' && method === 'POST') {
          const args = await readJsonBody(request);
          const res = await execTool(name, args, effectiveEnv);
          logStructured(res.success ? 'info' : 'warn', 'tool_executed', { requestId, toolName: name, success: res.success, durationMs: res.durationMs });
          return jsonResp(res, 200, requestId);
        }
      }

      // Executions
      if (path === '/executions' && method === 'GET') {
        const st = url.searchParams.get('status');
        return jsonResp(st ? state.executions.filter((e) => e.status === st.toUpperCase()) : state.executions, 200, requestId);
      }
      const exMatch = path.match(/^\/executions\/([^/]+)(\/cancel|\/rerun)?$/);
      if (exMatch) {
        const [, id, sub] = exMatch;
        const exec = state.executions.find((e) => e.id === id);
        if (!exec && sub !== '/rerun') return jsonResp({ message: 'Execution not found' }, 404, requestId);
        if (!sub && method === 'GET') return jsonResp(buildDetail(state, exec), 200, requestId);
        if (sub === '/cancel' && method === 'POST') {
          exec.cancelRequested = true;
          exec.status = 'CANCELLED';
          exec.finishedAt = nowIso();
          return jsonResp(exec, 200, requestId);
        }
        if (sub === '/rerun' && method === 'POST') {
          const body = await readJsonBody(request);
          const wf = state.workflows.find((w) => w.id === (exec?.workflowId || body.workflow?.id)) || body.workflow;
          if (!wf || !Array.isArray(wf.steps)) return jsonResp({ message: 'Original workflow missing' }, 404, requestId);
          if (Array.isArray(body.agents)) {
            for (const ag of body.agents) {
              if (ag?.id && !state.agents.some((e) => e.id === ag.id)) state.agents.push(ag);
            }
          }
          const input = body.input && Object.keys(body.input).length
            ? body.input
            : exec ? JSON.parse(exec.inputJson || '{}') : (wf.defaultInput || {});
          const fresh = await runWorkflow(state, wf, input, 'admin@agentforge.local', effectiveEnv);
          return jsonResp({ ...fresh, _detail: buildDetail(state, fresh) }, 200, requestId);
        }
      }

      // Approvals
      if (path === '/approvals' && method === 'GET') return jsonResp(state.approvals, 200, requestId);
      const apMatch = path.match(/^\/approvals\/([^/]+)\/decide$/);
      if (apMatch && method === 'POST') {
        const body = await readJsonBody(request);
        let a = state.approvals.find((x) => x.id === apMatch[1]);
        let exec = a ? state.executions.find((e) => e.id === a.executionId) : null;
        if (!a && body.detail?.execution && body.detail?.approvals) {
          exec = body.detail.execution;
          state.executions.unshift(exec);
          state.steps[exec.id] = body.detail.steps || [];
          state.toolCalls[exec.id] = body.detail.toolCalls || [];
          for (const ap of body.detail.approvals) {
            if (!state.approvals.some((x) => x.id === ap.id)) state.approvals.unshift(ap);
          }
          a = state.approvals.find((x) => x.id === apMatch[1]);
        }
        if (!a) return jsonResp({ message: 'Approval not found' }, 404, requestId);

        let wf = exec ? state.workflows.find((w) => w.id === exec.workflowId) : null;
        if (!wf && body.workflow) { wf = body.workflow; state.workflows.unshift(wf); }
        if (Array.isArray(body.agents)) {
          for (const ag of body.agents) {
            if (ag?.id && !state.agents.some((e) => e.id === ag.id)) state.agents.push(ag);
          }
        }

        a.status = body.approved ? 'APPROVED' : 'REJECTED';
        a.decidedBy = 'admin@agentforge.local';
        a.decisionNote = body.note || '';
        a.decidedAt = nowIso();
        if (exec && wf) {
          const es = (state.steps[exec.id] || [])[exec.currentStepIndex];
          if (!body.approved) {
            if (es) { es.status = 'FAILED'; es.finishedAt = nowIso(); }
            exec.status = 'CANCELLED';
            exec.errorMessage = 'Human approval rejected';
            exec.finishedAt = nowIso();
          } else {
            if (es) { es.status = 'COMPLETED'; es.outputJson = JSON.stringify({ approved: true }); es.finishedAt = nowIso(); }
            state.auditLogs.unshift({ id: uid(), actor: 'admin@agentforge.local', action: 'APPROVAL_GRANTED', resourceType: 'WORKFLOW_EXECUTION', resourceId: exec.id, detailsJson: '{}', createdAt: nowIso() });
            await continueLoop(state, exec, wf, exec.currentStepIndex + 1, effectiveEnv);
          }
        }
        return jsonResp({ approval: a, execution: exec, _detail: exec ? buildDetail(state, exec) : undefined }, 200, requestId);
      }

      // Live LLM connection diagnostic
      if (path === '/settings/test-llm' && method === 'POST') {
        if (llmCfg.mode === 'error') return jsonResp({ ok: false, error: llmCfg.error }, 400, requestId);
        if (llmCfg.isMock) return jsonResp({ ok: false, error: 'No real LLM API key provided. Enter your key in Settings.' }, 400, requestId);
        const t0 = Date.now();
        try {
          const resp = await callOpenAiCompatible({
            config: { ...llmCfg, timeoutSeconds: Math.min(llmCfg.timeoutSeconds, 20) },
            systemPrompt: 'Reply with exactly: OK',
            messages: [{ role: 'user', content: 'Connection check' }],
            maxTokens: 16,
          });
          return jsonResp({ ok: true, provider: resp.provider, model: resp.model, latencyMs: Date.now() - t0, reply: resp.content.slice(0, 80) }, 200, requestId);
        } catch (err) {
          return jsonResp({ ok: false, error: err.message, latencyMs: Date.now() - t0 }, 400, requestId);
        }
      }

      // Settings (never exposes secret values)
      if (path === '/settings') {
        return jsonResp({
          llm: {
            configuredMode: llmCfg.configuredMode,
            activeProvider: llmCfg.providerName,
            activeModel: llmCfg.model,
            apiKeyConfigured: llmCfg.hasApiKey,
            mockMode: llmCfg.isMock,
            baseUrl: llmCfg.baseUrl,
            timeoutSeconds: llmCfg.timeoutSeconds,
            error: llmCfg.error || null,
          },
          security: {
            allowedHttpDomains: SAFE_DOMAINS,
            ssrfProtection: true,
            shellExecutionPermitted: false,
            arbitraryCodeExecutionPermitted: false,
            promptInjectionBoundary: true,
            githubTokenConfigured: Boolean(effectiveEnv.GITHUB_TOKEN && String(effectiveEnv.GITHUB_TOKEN).trim()),
            githubMockFallbackEnabled: false,
          },
          executionDefaults: { defaultMaxSteps: 8, defaultMaxDurationSeconds: 90, defaultTokenBudget: 14000 },
          health: buildHealthPayload(effectiveEnv, requestId),
        }, 200, requestId);
      }

      if (path === '/settings/audit-logs') {
        return jsonResp(state.auditLogs.slice(0, 100), 200, requestId);
      }

      return jsonResp({ message: `Not found: ${path}`, requestId }, 404, requestId);
    } catch (e) {
      const status = Number(e?.status) >= 400 && Number(e?.status) < 600 ? Number(e.status) : 500;
      logStructured(status >= 500 ? 'error' : 'warn', 'api_error', { requestId, method, path, status, durationMs: Date.now() - startedMs, error: e.message });
      return jsonResp({ message: redactSecrets(String(e.message || e)), requestId }, status, requestId);
    }
  },
};
