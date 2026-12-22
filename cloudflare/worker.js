// AgentForge Cloudflare Edge Worker (Free Tier)
// - Static assets are served FREE via Workers Static Assets (run_worker_first only for /api/*).
// - When BACKEND_ORIGIN env var is set, /api/* transparently proxies to the Java 21 Spring Boot backend.
// - Otherwise, serves an interactive free-tier edge demo API (in-memory per isolate) so the deployed UI is immediately usable.

const SAFE_DOMAINS = ['api.github.com', 'raw.githubusercontent.com', 'httpbin.org', 'jsonplaceholder.typicode.com'];

const TOOLS = [
  {
    name: 'calculator',
    description: 'Evaluates arithmetic expressions safely using a recursive-descent parser (no eval).',
    category: 'utility',
    sensitive: false,
    safetyNote: 'Pure in-memory math parser. Supports +, -, *, /, %, ^, parentheses.',
    inputSchema: [
      { name: 'expression', type: 'string', description: "Arithmetic expression, e.g. '(120 + 80) * 3 / 4'", required: true },
      { name: 'precision', type: 'number', description: 'Decimal rounding precision (0-10)', required: false, defaultValue: 4 },
    ],
  },
  {
    name: 'datetime',
    description: 'Date and time utilities: current timestamp, offset add, and duration diff.',
    category: 'utility',
    sensitive: false,
    safetyNote: 'Pure Date computation. No external calls.',
    inputSchema: [
      { name: 'operation', type: 'string', description: 'Operation: now | add | diff | format', required: true, defaultValue: 'now' },
      { name: 'timezone', type: 'string', description: 'IANA timezone (e.g. UTC)', required: false, defaultValue: 'UTC' },
      { name: 'timestamp', type: 'string', description: 'ISO-8601 timestamp', required: false },
      { name: 'otherTimestamp', type: 'string', description: 'Second ISO-8601 timestamp for diff', required: false },
      { name: 'amount', type: 'number', description: 'Units to add', required: false, defaultValue: 0 },
      { name: 'unit', type: 'string', description: 'minutes | hours | days', required: false, defaultValue: 'days' },
    ],
  },
  {
    name: 'http_get',
    description: 'Read-only HTTP GET strictly against explicitly allowlisted safe domains with SSRF protection.',
    category: 'network',
    sensitive: false,
    safetyNote: 'Blocks localhost, private IPs, metadata hosts, and domains outside the allowlist.',
    inputSchema: [
      { name: 'url', type: 'string', description: 'HTTPS URL on an allowlisted domain', required: true },
    ],
  },
  {
    name: 'github_repo',
    description: 'Retrieves repository metadata from the official GitHub REST API.',
    category: 'integration',
    sensitive: false,
    safetyNote: 'Read-only requests to api.github.com with deterministic fallback if rate-limited.',
    inputSchema: [
      { name: 'repoUrl', type: 'string', description: 'GitHub URL or owner/repo', required: true },
    ],
  },
  {
    name: 'text_json',
    description: 'Processes text and JSON safely: stats, validate_json, keys, extract, truncate.',
    category: 'data',
    sensitive: false,
    safetyNote: 'In-memory text/JSON transformation. No scripts.',
    inputSchema: [
      { name: 'operation', type: 'string', description: 'stats | validate_json | keys | extract | truncate', required: true, defaultValue: 'stats' },
      { name: 'input', type: 'string', description: 'Text or JSON payload', required: true },
      { name: 'path', type: 'string', description: 'Dot-delimited JSON path', required: false },
      { name: 'maxLength', type: 'number', description: 'Max length for truncate', required: false, defaultValue: 500 },
    ],
  },
  {
    name: 'workflow_log',
    description: 'Emits a structured log message recorded into execution history.',
    category: 'observability',
    sensitive: false,
    safetyNote: 'Read-safe structured logging only.',
    inputSchema: [
      { name: 'message', type: 'string', description: 'Structured log message', required: true },
      { name: 'level', type: 'string', description: 'INFO | WARN | ERROR', required: false, defaultValue: 'INFO' },
      { name: 'tag', type: 'string', description: 'Optional category tag', required: false, defaultValue: 'workflow' },
    ],
  },
];

// Per-isolate demo state, lazily initialized inside fetch handler (Workers forbid random/time in global scope)
let _state = null;
function getState() {
  if (!_state) {
    _state = createSeedState();
  }
  return _state;
}

function uid() {
  return crypto.randomUUID();
}

function nowIso() {
  return new Date().toISOString();
}

function createSeedState() {
  const ts = nowIso();
  const analystId = 'agent-repo-analyst';
  const opsId = 'agent-ops-assistant';
  const demoWfId = 'wf-github-demo';
  const approvalWfId = 'wf-approval-gate';
  const branchWfId = 'wf-branch-router';

  return {
    agents: [
      {
        id: analystId,
        name: 'Repository Analyst',
        description: 'Researches public GitHub repositories, analyzes metadata, and prepares concise engineering briefs.',
        systemPrompt: 'Use registered tools to gather factual metadata before summarizing.',
        modelName: 'auto',
        maxSteps: 6,
        maxDurationSeconds: 90,
        maxRetries: 2,
        tokenBudget: 6000,
        allowedTools: ['github_repo', 'text_json', 'datetime', 'workflow_log'],
        active: true,
        createdBy: 'system',
        createdAt: ts,
        updatedAt: ts,
      },
      {
        id: opsId,
        name: 'Operations Assistant',
        description: 'Runs safe utility calculations, timestamp checks, allowlisted HTTP probes, and structured logs.',
        systemPrompt: 'Validate all tool arguments and respect bounded execution limits.',
        modelName: 'auto',
        maxSteps: 5,
        maxDurationSeconds: 60,
        maxRetries: 1,
        tokenBudget: 4000,
        allowedTools: ['calculator', 'datetime', 'http_get', 'text_json', 'workflow_log'],
        active: true,
        createdBy: 'system',
        createdAt: ts,
        updatedAt: ts,
      },
    ],
    workflows: [
      {
        id: demoWfId,
        name: 'Research my GitHub repository and generate a project report',
        description: 'Retrieves GitHub repository metadata, runs a bounded agent review, summarizes findings, validates a structured JSON report, and logs completion.',
        triggerType: 'MANUAL',
        triggerConfig: {},
        defaultInput: { repoUrl: 'https://github.com/spring-projects/spring-boot' },
        status: 'ACTIVE',
        version: 1,
        demo: true,
        createdBy: 'system',
        createdAt: ts,
        updatedAt: ts,
        steps: [
          { id: 'fetch_repo', name: 'Fetch GitHub Metadata', type: 'TOOL_CALL', toolName: 'github_repo', config: { repoUrl: '{{input.repoUrl}}' }, maxRetries: 2, requireApproval: false, description: 'Calls the official GitHub REST API.' },
          { id: 'timestamp', name: 'Record Analysis Timestamp', type: 'TOOL_CALL', toolName: 'datetime', config: { operation: 'now', timezone: 'UTC' }, maxRetries: 1, requireApproval: false, description: 'Captures UTC timestamp.' },
          { id: 'agent_review', name: 'Agent Findings Review', type: 'AGENT_TASK', agentId: analystId, prompt: 'Inspect repository {{steps.fetch_repo.output.fullName}} and prepare observations.', config: {}, maxRetries: 1, requireApproval: false, description: 'Runs bounded Repository Analyst agent loop.' },
          { id: 'summarize_findings', name: 'Synthesize Executive Summary', type: 'LLM_PROMPT', prompt: 'Summarize technical profile and maintenance posture for {{steps.fetch_repo.output.fullName}}.', config: {}, maxRetries: 1, requireApproval: false, description: 'Summarizes findings via mock provider.' },
          { id: 'generate_report', name: 'Generate Structured Project Report', type: 'REPORT_GENERATOR', prompt: 'Generate validated JSON project report for {{steps.fetch_repo.output.fullName}}.', config: {}, maxRetries: 1, requireApproval: false, description: 'Persists structured JSON report.' },
          { id: 'audit_log', name: 'Log Report Completion', type: 'TOOL_CALL', toolName: 'workflow_log', config: { level: 'INFO', tag: 'github-demo', message: 'Structured report generated for {{steps.fetch_repo.output.fullName}}' }, maxRetries: 0, requireApproval: false, description: 'Records completion log.' },
        ],
      },
      {
        id: approvalWfId,
        name: 'Production Change Gate (Human Approval)',
        description: 'Demonstrates bounded execution pausing for explicit human approval before proceeding with consequential actions.',
        triggerType: 'MANUAL',
        triggerConfig: {},
        defaultInput: { serviceName: 'billing-worker', instances: 4, hourlyRate: 0.19 },
        status: 'ACTIVE',
        version: 1,
        demo: false,
        createdBy: 'system',
        createdAt: ts,
        updatedAt: ts,
        steps: [
          { id: 'estimate_cost', name: 'Compute Deployment Budget', type: 'TOOL_CALL', toolName: 'calculator', config: { expression: '({{input.instances}} * {{input.hourlyRate}}) * 24 * 30', precision: 2 }, maxRetries: 1, requireApproval: false, description: 'Calculates projected 30-day cost.' },
          { id: 'human_gate', name: 'Approve Production Change', type: 'HUMAN_APPROVAL', config: {}, maxRetries: 0, requireApproval: true, description: 'Pause execution until an operator approves projected cost ${{steps.estimate_cost.output.formatted}}/month for {{input.serviceName}}.' },
          { id: 'record_approval', name: 'Log Approved Action', type: 'TOOL_CALL', toolName: 'workflow_log', config: { level: 'INFO', tag: 'release-gate', message: 'Approved deployment for {{input.serviceName}} (${{steps.estimate_cost.output.formatted}}/mo).' }, maxRetries: 0, requireApproval: false, description: 'Logs approved action.' },
        ],
      },
      {
        id: branchWfId,
        name: 'Conditional Triage Router (Branching)',
        description: 'Evaluates safe comparator condition ({{input.stars}} >= 1000) to route repositories between high-priority and standard queues.',
        triggerType: 'MANUAL',
        triggerConfig: {},
        defaultInput: { repo: 'spring-projects/spring-boot', stars: 12480 },
        status: 'ACTIVE',
        version: 1,
        demo: false,
        createdBy: 'system',
        createdAt: ts,
        updatedAt: ts,
        steps: [
          { id: 'check_priority', name: 'Evaluate Adoption Threshold', type: 'CONDITION', condition: '{{input.stars}} >= 1000', nextStepOnTrue: 'high_priority_log', nextStepOnFalse: 'standard_log', config: {}, maxRetries: 0, requireApproval: false, description: 'Routes true/false branch without eval.' },
          { id: 'high_priority_log', name: 'Log High-Priority Repository', type: 'TOOL_CALL', toolName: 'workflow_log', config: { level: 'INFO', tag: 'triage-high', message: 'High-priority repo {{input.repo}} ({{input.stars}} stars) routed to architecture review.' }, maxRetries: 0, requireApproval: false, description: 'High-priority branch.' },
          { id: 'finish_branch', name: 'End High-Priority Branch', type: 'CONDITION', condition: 'true', nextStepOnTrue: 'END', nextStepOnFalse: 'END', config: {}, maxRetries: 0, requireApproval: false, description: 'Terminates true branch.' },
          { id: 'standard_log', name: 'Log Standard Queue', type: 'TOOL_CALL', toolName: 'workflow_log', config: { level: 'INFO', tag: 'triage-standard', message: 'Repository {{input.repo}} ({{input.stars}} stars) queued for standard evaluation.' }, maxRetries: 0, requireApproval: false, description: 'Standard branch.' },
        ],
      },
    ],
    executions: [],
    steps: {},
    toolCalls: {},
    approvals: [],
    auditLogs: [
      { id: uid(), actor: 'system', action: 'EDGE_DEMO_INITIALIZED', resourceType: 'SYSTEM', resourceId: 'cloudflare-free', detailsJson: '{"mode":"edge-demo"}', createdAt: ts },
    ],
  };
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function interpolate(str, input, outputs) {
  if (typeof str !== 'string' || !str.includes('{{')) return str;
  return str.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*}}/g, (_, expr) => {
    const parts = expr.split('.');
    let val;
    if (parts[0] === 'input') {
      val = parts.slice(1).reduce((acc, k) => (acc && typeof acc === 'object' ? acc[k] : undefined), input);
    } else if (parts[0] === 'steps' && parts[2] === 'output') {
      const base = outputs[parts[1]];
      val = parts.length === 3 ? base : parts.slice(3).reduce((acc, k) => (acc && typeof acc === 'object' ? acc[k] : undefined), base);
    }
    if (val === undefined || val === null) return '';
    return typeof val === 'string' ? val : JSON.stringify(val);
  });
}

function interpolateObj(obj, input, outputs) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    out[k] = typeof v === 'string' ? interpolate(v, input, outputs) : v;
  }
  return out;
}

// Pure recursive-descent arithmetic parser (no eval / Function)
function evalMath(expr) {
  const s = String(expr || '').trim();
  if (!s || s.length > 300) throw new Error('Expression must be 1-300 characters');
  let pos = -1;
  let ch = '';
  const next = () => { ch = ++pos < s.length ? s[pos] : ''; };
  const eat = (t) => { while (ch === ' ' || ch === '\t') next(); if (ch === t) { next(); return true; } return false; };
  const parseExpr = () => {
    let x = parseTerm();
    while (true) {
      if (eat('+')) x += parseTerm();
      else if (eat('-')) x -= parseTerm();
      else return x;
    }
  };
  const parseTerm = () => {
    let x = parseFactor();
    while (true) {
      if (eat('*')) x *= parseFactor();
      else if (eat('/')) { const d = parseFactor(); if (d === 0) throw new Error('Division by zero'); x /= d; }
      else if (eat('%')) { const d = parseFactor(); if (d === 0) throw new Error('Modulo by zero'); x %= d; }
      else return x;
    }
  };
  const parseFactor = () => {
    if (eat('+')) return +parseFactor();
    if (eat('-')) return -parseFactor();
    let x;
    const start = pos;
    if (eat('(')) {
      x = parseExpr();
      if (!eat(')')) throw new Error('Missing closing parenthesis');
    } else if ((ch >= '0' && ch <= '9') || ch === '.') {
      while ((ch >= '0' && ch <= '9') || ch === '.') next();
      x = parseFloat(s.slice(start, pos));
    } else {
      throw new Error(`Unexpected token at position ${pos}`);
    }
    if (eat('^')) x = Math.pow(x, parseFactor());
    return x;
  };
  next();
  const result = parseExpr();
  if (pos < s.length || !Number.isFinite(result)) throw new Error('Invalid arithmetic expression');
  return result;
}

function evalCondition(raw, input, outputs) {
  const resolved = String(interpolate(String(raw || ''), input, outputs)).trim();
  for (const op of ['>=', '<=', '==', '!=', '>', '<']) {
    const idx = resolved.indexOf(op);
    if (idx > 0) {
      const l = resolved.slice(0, idx).trim().replace(/^['"]|['"]$/g, '');
      const r = resolved.slice(idx + op.length).trim().replace(/^['"]|['"]$/g, '');
      const ln = Number(l), rn = Number(r);
      if (!Number.isNaN(ln) && !Number.isNaN(rn) && l !== '' && r !== '') {
        if (op === '>') return ln > rn;
        if (op === '<') return ln < rn;
        if (op === '>=') return ln >= rn;
        if (op === '<=') return ln <= rn;
        if (op === '==') return ln === rn;
        if (op === '!=') return ln !== rn;
      }
      if (op === '==') return l.toLowerCase() === r.toLowerCase();
      if (op === '!=') return l.toLowerCase() !== r.toLowerCase();
      return op === '>' ? l > r : op === '<' ? l < r : op === '>=' ? l >= r : l <= r;
    }
  }
  return resolved.toLowerCase() === 'true';
}

function parseGitHub(raw) {
  const v = String(raw || '').trim();
  const path = v.startsWith('http') ? new URL(v).pathname.replace(/^\/repos\//, '') : v;
  const parts = path.replace(/^\/+|\/+$/g, '').replace(/\.git$/, '').split('/');
  if (parts.length < 2) throw new Error('Expected owner/repo or https://github.com/owner/repo');
  return [parts[0], parts[1]];
}

async function execTool(name, args = {}) {
  const t0 = Date.now();
  try {
    let output = {};
    if (name === 'calculator') {
      if (!args.expression) throw new Error("Missing required argument 'expression'");
      const precision = Math.max(0, Math.min(10, Number(args.precision ?? 4)));
      const val = Number(evalMath(args.expression).toFixed(precision));
      output = { expression: String(args.expression), result: val, formatted: String(val) };
    } else if (name === 'datetime') {
      const op = String(args.operation || 'now').toLowerCase();
      const now = new Date();
      if (op === 'now') {
        output = { operation: 'now', timezone: args.timezone || 'UTC', iso: now.toISOString(), date: now.toISOString().slice(0, 10), epochSeconds: Math.floor(now.getTime() / 1000) };
      } else if (op === 'diff') {
        const a = new Date(args.timestamp || now.toISOString());
        const b = new Date(args.otherTimestamp || now.toISOString());
        const secs = Math.floor((b - a) / 1000);
        output = { operation: 'diff', from: a.toISOString(), to: b.toISOString(), seconds: secs, hours: Math.floor(secs / 3600), days: Math.floor(secs / 86400) };
      } else {
        output = { operation: op, iso: now.toISOString() };
      }
    } else if (name === 'http_get') {
      const u = new URL(String(args.url || ''));
      const host = u.hostname.toLowerCase();
      if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Only HTTP/HTTPS URLs are permitted');
      if (!SAFE_DOMAINS.some((d) => host === d || host.endsWith('.' + d))) {
        throw new Error(`Host '${host}' is not in the configured safe domain allowlist: ${SAFE_DOMAINS.join(', ')}`);
      }
      const r = await fetch(u.toString(), { headers: { 'User-Agent': 'AgentForge-Edge/0.1' }, redirect: 'manual' });
      const body = (await r.text()).slice(0, 4000);
      output = { url: u.toString(), statusCode: r.status, contentType: r.headers.get('content-type') || 'unknown', body };
    } else if (name === 'github_repo') {
      const [owner, repo] = parseGitHub(args.repoUrl);
      try {
        const r = await fetch(`https://api.github.com/repos/${owner}/${repo}`, {
          headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'AgentForge-Edge/0.1' },
        });
        if (!r.ok) throw new Error(`GitHub HTTP ${r.status}`);
        const d = await r.json();
        output = {
          source: 'github_api',
          fullName: d.full_name,
          owner,
          name: d.name,
          htmlUrl: d.html_url,
          description: d.description || 'No description provided.',
          primaryLanguage: d.language || 'Unknown',
          stars: d.stargazers_count || 0,
          forks: d.forks_count || 0,
          openIssues: d.open_issues_count || 0,
          defaultBranch: d.default_branch || 'main',
          license: d.license?.spdx_id || 'None',
          languages: { [d.language || 'Unknown']: d.size || 1000 },
        };
      } catch (err) {
        output = {
          source: 'deterministic_mock_fallback',
          fallbackReason: String(err.message || err),
          fullName: `${owner}/${repo}`,
          owner,
          name: repo,
          htmlUrl: `https://github.com/${owner}/${repo}`,
          description: `Snapshot metadata for ${owner}/${repo} (GitHub API unavailable or rate-limited).`,
          primaryLanguage: 'Java',
          stars: 12480,
          forks: 2310,
          openIssues: 142,
          defaultBranch: 'main',
          license: 'Apache-2.0',
          languages: { Java: 684200, TypeScript: 142500, Shell: 8200 },
        };
      }
    } else if (name === 'text_json') {
      const op = String(args.operation || 'stats').toLowerCase();
      const input = String(args.input ?? '');
      if (op === 'stats') {
        output = { operation: op, characters: input.length, words: input.trim() ? input.trim().split(/\s+/).length : 0, lines: input ? input.split(/\r?\n/).length : 0 };
      } else if (op === 'validate_json') {
        const parsed = JSON.parse(input);
        output = { operation: op, valid: true, formatted: JSON.stringify(parsed, null, 2) };
      } else if (op === 'keys') {
        const parsed = JSON.parse(input);
        const keys = Object.keys(parsed);
        output = { operation: op, keys, count: keys.length };
      } else if (op === 'extract') {
        const parsed = JSON.parse(input);
        const val = String(args.path || '').split('.').reduce((acc, k) => (acc != null ? acc[k] : undefined), parsed);
        output = { operation: op, path: args.path, found: val !== undefined, value: val ?? null };
      } else if (op === 'truncate') {
        const max = Math.max(10, Number(args.maxLength || 500));
        output = { operation: op, truncated: input.length > max, result: input.length > max ? input.slice(0, max) + '...' : input };
      } else {
        throw new Error(`Unsupported operation: ${op}`);
      }
    } else if (name === 'workflow_log') {
      if (!args.message) throw new Error("Missing required argument 'message'");
      output = { logged: true, level: String(args.level || 'INFO').toUpperCase(), tag: args.tag || 'workflow', message: String(args.message).slice(0, 1000), timestamp: nowIso() };
    } else {
      throw new Error(`Unknown tool: ${name}`);
    }
    return { toolName: name, success: true, output, error: null, durationMs: Date.now() - t0 };
  } catch (e) {
    return { toolName: name, success: false, output: {}, error: String(e.message || e), durationMs: Date.now() - t0 };
  }
}

async function runWorkflow(wf, input, actor) {
  const state = getState();
  const execId = uid();
  const startedAt = nowIso();
  const tStart = Date.now();
  const exec = {
    id: execId,
    workflowId: wf.id,
    workflowName: wf.name,
    status: 'RUNNING',
    currentStepIndex: 0,
    currentStepId: wf.steps[0]?.id || null,
    inputJson: JSON.stringify(input || {}),
    outputJson: null,
    reportJson: null,
    errorMessage: null,
    totalTokens: 0,
    totalDurationMs: 0,
    cancelRequested: false,
    triggeredBy: actor,
    llmProvider: 'mock-edge',
    startedAt,
    finishedAt: null,
  };
  const execSteps = wf.steps.map((s, idx) => ({
    id: uid(),
    executionId: execId,
    stepId: s.id,
    stepName: s.name,
    stepType: s.type,
    stepOrder: idx,
    status: 'PENDING',
    inputJson: null,
    outputJson: null,
    errorMessage: null,
    attemptCount: 0,
    maxRetries: s.maxRetries || 0,
    durationMs: 0,
    tokensUsed: 0,
    startedAt: null,
    finishedAt: null,
  }));
  state.executions.unshift(exec);
  state.steps[execId] = execSteps;
  state.toolCalls[execId] = [];
  state.auditLogs.unshift({ id: uid(), actor, action: 'EXECUTION_STARTED', resourceType: 'WORKFLOW_EXECUTION', resourceId: execId, detailsJson: '{}', createdAt: nowIso() });

  await continueLoop(exec, wf, 0);
  return exec;
}

async function continueLoop(exec, wf, startIdx) {
  const state = getState();
  const execSteps = state.steps[exec.id];
  const toolCalls = state.toolCalls[exec.id];
  const input = JSON.parse(exec.inputJson || '{}');
  const stepOutputs = {};
  let lastOutput = {};
  for (const es of execSteps) {
    if (es.status === 'COMPLETED' && es.outputJson) {
      const parsed = JSON.parse(es.outputJson);
      stepOutputs[es.stepId] = parsed;
      lastOutput = parsed;
    }
  }

  for (let i = startIdx; i < wf.steps.length; i++) {
    const def = wf.steps[i];
    const es = execSteps[i];
    exec.currentStepIndex = i;
    exec.currentStepId = def.id;

    if (def.type === 'HUMAN_APPROVAL' || def.requireApproval) {
      const summary = interpolate(def.description || `Approval required for step '${def.name}'`, input, stepOutputs);
      es.status = 'AWAITING_APPROVAL';
      es.startedAt = nowIso();
      es.inputJson = JSON.stringify({ summary });
      exec.status = 'AWAITING_APPROVAL';
      state.approvals.unshift({
        id: uid(),
        executionId: exec.id,
        stepId: def.id,
        stepName: def.name,
        actionSummary: summary,
        payloadJson: JSON.stringify(lastOutput),
        status: 'PENDING',
        requestedBy: exec.triggeredBy,
        requestedAt: nowIso(),
      });
      state.auditLogs.unshift({ id: uid(), actor: 'engine', action: 'APPROVAL_REQUESTED', resourceType: 'APPROVAL', resourceId: exec.id, detailsJson: '{}', createdAt: nowIso() });
      return;
    }

    const st0 = Date.now();
    es.status = 'RUNNING';
    es.startedAt = nowIso();
    es.attemptCount = 1;
    const resolvedConfig = interpolateObj(def.config || {}, input, stepOutputs);
    es.inputJson = JSON.stringify(resolvedConfig);

    let out = {};
    let tokens = 0;

    if (def.type === 'TOOL_CALL') {
      const res = await execTool(def.toolName, resolvedConfig);
      toolCalls.push({ id: uid(), executionId: exec.id, stepId: def.id, toolName: def.toolName, argumentsJson: JSON.stringify(resolvedConfig), resultJson: res.success ? JSON.stringify(res.output) : null, status: res.success ? 'SUCCESS' : 'ERROR', errorMessage: res.error, durationMs: res.durationMs, iteration: 1, createdAt: nowIso() });
      if (!res.success) {
        es.status = 'FAILED';
        es.errorMessage = res.error;
        es.finishedAt = nowIso();
        exec.status = 'FAILED';
        exec.errorMessage = `Step '${def.name}' failed: ${res.error}`;
        exec.finishedAt = nowIso();
        exec.totalDurationMs = Date.now() - new Date(exec.startedAt).getTime();
        return;
      }
      out = res.output;
    } else if (def.type === 'CONDITION') {
      const matched = evalCondition(def.condition, input, stepOutputs);
      const target = matched ? def.nextStepOnTrue : def.nextStepOnFalse;
      out = { expression: def.condition, matched, branch: matched ? 'true' : 'false', nextStep: target || 'next_sequential' };
    } else if (def.type === 'LLM_PROMPT') {
      tokens = 88;
      out = { provider: 'mock-edge', model: 'agentforge-mock-v1', response: `Synthesized findings for ${stepOutputs.fetch_repo?.fullName || 'target'} via Cloudflare Free-Tier Edge Demo.`, tokens };
    } else if (def.type === 'AGENT_TASK') {
      tokens = 112;
      out = { provider: 'mock-edge', iterations: 1, stopReason: 'COMPLETED', answer: `Bounded agent inspected ${stepOutputs.fetch_repo?.fullName || 'input'} within step and token limits.`, tokens };
    } else if (def.type === 'REPORT_GENERATOR') {
      tokens = 390;
      const meta = stepOutputs.fetch_repo || {};
      const stars = Number(meta.stars || 0);
      const issues = Number(meta.openIssues || 0);
      const ratio = issues / Math.max(1, stars);
      const report = {
        title: `Repository Research Report: ${meta.fullName || input.repoUrl || 'Repository'}`,
        generatedAt: nowIso(),
        provider: 'mock-edge',
        dataSource: meta.source || 'github_api',
        repository: { fullName: meta.fullName, url: meta.htmlUrl, description: meta.description, defaultBranch: meta.defaultBranch, license: meta.license, primaryLanguage: meta.primaryLanguage },
        metrics: { stars, forks: Number(meta.forks || 0), openIssues: issues, healthAssessment: ratio < 0.03 ? 'Healthy (low issue-to-star ratio)' : ratio < 0.1 ? 'Active (moderate backlog)' : 'High issue volume — triage recommended' },
        executiveSummary: `${meta.fullName || 'Target repository'} is an active ${meta.primaryLanguage || 'software'} project (${meta.license || 'Unspecified'} license) with ${stars.toLocaleString()} stars and ${issues.toLocaleString()} open issues. Generated on Cloudflare Workers Free Tier.`,
        techStack: meta.languages ? Object.keys(meta.languages) : [meta.primaryLanguage || 'Unknown'],
        keyFindings: [
          `Primary language: ${meta.primaryLanguage || 'Unknown'} on branch '${meta.defaultBranch || 'main'}'.`,
          `Community adoption: ${stars} stars and ${meta.forks || 0} forks.`,
          `Backlog: ${issues} open issues.`,
          `License: ${meta.license || 'Unspecified'}.`,
        ],
        recommendations: [
          'Pin release tags or commit SHAs in production dependencies.',
          'Review recent security advisories and open bug issues.',
          'Attach BACKEND_ORIGIN to connect this UI to the Java 21 Spring Boot + PostgreSQL backend.',
        ],
      };
      exec.reportJson = JSON.stringify(report);
      out = { validated: true, provider: 'mock-edge', report };
    }

    es.durationMs = Date.now() - st0;
    es.tokensUsed = tokens;
    es.status = 'COMPLETED';
    es.outputJson = JSON.stringify(out);
    es.finishedAt = nowIso();
    exec.totalTokens += tokens;
    stepOutputs[def.id] = out;
    lastOutput = out;

    if (def.type === 'CONDITION') {
      const targetId = out.matched ? def.nextStepOnTrue : def.nextStepOnFalse;
      if (targetId === 'END') {
        for (let k = i + 1; k < execSteps.length; k++) if (execSteps[k].status === 'PENDING') execSteps[k].status = 'SKIPPED';
        break;
      }
      const nextIdx = wf.steps.findIndex((s) => s.id === targetId);
      if (nextIdx > i) {
        for (let k = i + 1; k < nextIdx; k++) if (execSteps[k].status === 'PENDING') execSteps[k].status = 'SKIPPED';
        i = nextIdx - 1;
      }
    }
  }

  exec.status = 'COMPLETED';
  exec.outputJson = JSON.stringify(lastOutput);
  exec.finishedAt = nowIso();
  exec.totalDurationMs = Date.now() - new Date(exec.startedAt).getTime();
  state.auditLogs.unshift({ id: uid(), actor: 'engine', action: 'EXECUTION_COMPLETED', resourceType: 'WORKFLOW_EXECUTION', resourceId: exec.id, detailsJson: '{}', createdAt: nowIso() });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Optional transparent proxy to the real Java 21 Spring Boot backend
    if (url.pathname.startsWith('/api/') && env.BACKEND_ORIGIN) {
      const target = `${env.BACKEND_ORIGIN.replace(/\/+$/, '')}${url.pathname}${url.search}`;
      return fetch(new Request(target, request));
    }

    if (!url.pathname.startsWith('/api/v1/')) {
      return env.ASSETS.fetch(request);
    }

    const path = url.pathname.slice('/api/v1'.length);
    const method = request.method;
    const state = getState();

    try {
      // Auth
      if (path === '/auth/login' && method === 'POST') {
        const body = await request.json();
        const user = { id: 'edge-admin', email: body.email || 'admin@agentforge.local', displayName: 'Admin Engineer', role: 'ADMIN' };
        state.auditLogs.unshift({ id: uid(), actor: user.email, action: 'LOGIN', resourceType: 'USER', resourceId: user.id, detailsJson: '{}', createdAt: nowIso() });
        return json({ token: 'edge-demo-token', user });
      }
      if (path === '/auth/register' && method === 'POST') {
        const body = await request.json();
        const user = { id: uid(), email: body.email, displayName: body.displayName || 'Operator', role: 'OPERATOR' };
        return json({ token: 'edge-demo-token', user });
      }
      if (path === '/auth/me') {
        return json({ id: 'edge-admin', email: 'admin@agentforge.local', displayName: 'Admin Engineer', role: 'ADMIN' });
      }

      // Overview
      if (path === '/overview') {
        const completed = state.executions.filter((e) => e.status === 'COMPLETED').length;
        const failed = state.executions.filter((e) => e.status === 'FAILED').length;
        const running = state.executions.filter((e) => e.status === 'RUNNING').length;
        const totalTokens = state.executions.reduce((s, e) => s + (e.totalTokens || 0), 0);
        const avgDur = state.executions.length ? Math.round(state.executions.reduce((s, e) => s + (e.totalDurationMs || 0), 0) / state.executions.length) : 0;
        return json({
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
          activeLlmProvider: 'mock-edge',
          activeLlmModel: 'agentforge-cf-free-v1',
          demoWorkflowId: state.workflows.find((w) => w.demo)?.id || null,
          recentExecutions: state.executions.slice(0, 8),
        });
      }

      // Workflows
      if (path === '/workflows' && method === 'GET') return json(state.workflows);
      if (path === '/workflows' && method === 'POST') {
        const body = await request.json();
        const wf = { ...body, id: uid(), version: 1, demo: false, createdBy: 'admin@agentforge.local', createdAt: nowIso(), updatedAt: nowIso() };
        state.workflows.unshift(wf);
        return json(wf);
      }
      const wfMatch = path.match(/^\/workflows\/([^/]+)(\/duplicate|\/run)?$/);
      if (wfMatch) {
        const [, id, sub] = wfMatch;
        const wf = state.workflows.find((w) => w.id === id);
        if (!wf) return json({ message: 'Workflow not found' }, 404);
        if (!sub && method === 'GET') return json(wf);
        if (!sub && method === 'PUT') {
          const body = await request.json();
          Object.assign(wf, body, { version: wf.version + 1, updatedAt: nowIso() });
          return json(wf);
        }
        if (!sub && method === 'DELETE') {
          state.workflows = state.workflows.filter((w) => w.id !== id);
          return json({ deleted: true, id });
        }
        if (sub === '/duplicate' && method === 'POST') {
          const copy = { ...JSON.parse(JSON.stringify(wf)), id: uid(), name: `${wf.name} (Copy)`, demo: false, status: 'DRAFT', version: 1, createdAt: nowIso(), updatedAt: nowIso() };
          state.workflows.unshift(copy);
          return json(copy);
        }
        if (sub === '/run' && method === 'POST') {
          const body = await request.json().catch(() => ({}));
          const input = body.input && Object.keys(body.input).length ? body.input : (wf.defaultInput || {});
          const exec = await runWorkflow(wf, input, 'admin@agentforge.local');
          return json(exec);
        }
      }

      // Agents
      if (path === '/agents' && method === 'GET') return json(state.agents);
      if (path === '/agents' && method === 'POST') {
        const body = await request.json();
        const ag = { ...body, id: uid(), createdBy: 'admin@agentforge.local', createdAt: nowIso(), updatedAt: nowIso() };
        state.agents.unshift(ag);
        return json(ag);
      }
      const agMatch = path.match(/^\/agents\/([^/]+)$/);
      if (agMatch) {
        const id = agMatch[1];
        const ag = state.agents.find((a) => a.id === id);
        if (!ag) return json({ message: 'Agent not found' }, 404);
        if (method === 'PUT') {
          Object.assign(ag, await request.json(), { updatedAt: nowIso() });
          return json(ag);
        }
        if (method === 'DELETE') {
          state.agents = state.agents.filter((a) => a.id !== id);
          return json({ deleted: true, id });
        }
      }

      // Tools
      if (path === '/tools' && method === 'GET') return json(TOOLS);
      const toolMatch = path.match(/^\/tools\/([^/]+)(\/execute)?$/);
      if (toolMatch) {
        const [, name, sub] = toolMatch;
        if (!sub && method === 'GET') {
          const t = TOOLS.find((x) => x.name === name);
          return t ? json(t) : json({ message: 'Unknown tool' }, 404);
        }
        if (sub === '/execute' && method === 'POST') {
          const args = await request.json().catch(() => ({}));
          return json(await execTool(name, args));
        }
      }

      // Executions
      if (path === '/executions' && method === 'GET') {
        const st = url.searchParams.get('status');
        return json(st ? state.executions.filter((e) => e.status === st.toUpperCase()) : state.executions);
      }
      const exMatch = path.match(/^\/executions\/([^/]+)(\/cancel|\/rerun)?$/);
      if (exMatch) {
        const [, id, sub] = exMatch;
        const exec = state.executions.find((e) => e.id === id);
        if (!exec) return json({ message: 'Execution not found' }, 404);
        if (!sub && method === 'GET') {
          return json({
            execution: exec,
            input: JSON.parse(exec.inputJson || 'null'),
            output: JSON.parse(exec.outputJson || 'null'),
            report: exec.reportJson ? JSON.parse(exec.reportJson) : null,
            steps: state.steps[id] || [],
            toolCalls: state.toolCalls[id] || [],
            approvals: state.approvals.filter((a) => a.executionId === id),
          });
        }
        if (sub === '/cancel' && method === 'POST') {
          exec.cancelRequested = true;
          exec.status = 'CANCELLED';
          exec.finishedAt = nowIso();
          return json(exec);
        }
        if (sub === '/rerun' && method === 'POST') {
          const wf = state.workflows.find((w) => w.id === exec.workflowId);
          if (!wf) return json({ message: 'Original workflow missing' }, 404);
          return json(await runWorkflow(wf, JSON.parse(exec.inputJson || '{}'), 'admin@agentforge.local'));
        }
      }

      // Approvals
      if (path === '/approvals' && method === 'GET') return json(state.approvals);
      const apMatch = path.match(/^\/approvals\/([^/]+)\/decide$/);
      if (apMatch && method === 'POST') {
        const a = state.approvals.find((x) => x.id === apMatch[1]);
        if (!a) return json({ message: 'Approval not found' }, 404);
        const body = await request.json();
        const exec = state.executions.find((e) => e.id === a.executionId);
        const wf = exec ? state.workflows.find((w) => w.id === exec.workflowId) : null;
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
            await continueLoop(exec, wf, exec.currentStepIndex + 1);
          }
        }
        return json({ approval: a, execution: exec });
      }

      // Settings
      if (path === '/settings') {
        return json({
          llm: {
            configuredMode: env.BACKEND_ORIGIN ? 'proxied' : 'cloudflare-edge-demo',
            activeProvider: env.BACKEND_ORIGIN ? 'backend' : 'mock-edge',
            activeModel: 'agentforge-cf-free-v1',
            apiKeyConfigured: false,
            baseUrl: env.BACKEND_ORIGIN || 'Cloudflare Workers Free Tier (set BACKEND_ORIGIN to connect Spring Boot)',
            timeoutSeconds: 30,
          },
          security: {
            allowedHttpDomains: SAFE_DOMAINS,
            ssrfProtection: true,
            shellExecutionPermitted: false,
            arbitraryCodeExecutionPermitted: false,
            githubTokenConfigured: false,
            githubMockFallbackEnabled: true,
          },
          executionDefaults: { defaultMaxSteps: 8, defaultMaxDurationSeconds: 120, defaultTokenBudget: 8000 },
        });
      }
      if (path === '/settings/audit-logs') {
        return json(state.auditLogs.slice(0, 100));
      }

      return json({ message: `Not found: ${path}` }, 404);
    } catch (e) {
      return json({ message: String(e.message || e) }, 500);
    }
  },
};
