// AgentForge Cloudflare Edge Worker (Free Tier)
// - Static assets are served FREE via Workers Static Assets (run_worker_first only for /api/*).
// - When BACKEND_ORIGIN is set, /api/* transparently proxies to the Java 21 Spring Boot + PostgreSQL backend.
// - Supports real OpenAI-compatible chat completion APIs with native tool calling via server-side secrets:
//     LLM_PROVIDER ("auto" | "openai" | "mock")
//     LLM_BASE_URL (default: "https://api.openai.com/v1")
//     LLM_API_KEY  (secret — never exposed to frontend or logged)
//     LLM_MODEL    (default: "gpt-4o-mini")
//     LLM_TIMEOUT_SECONDS (default: 45)
//     GITHUB_TOKEN (optional secret for higher GitHub API rate limits)
// - Never silently falls back to mock when a real provider is explicitly configured or fails.

const SAFE_DOMAINS = [
  'api.github.com',
  'raw.githubusercontent.com',
  'httpbin.org',
  'jsonplaceholder.typicode.com',
];

const MAX_FILE_BYTES = 100_000;
const DEFAULT_FILE_BYTES = 20_000;
const MAX_TREE_ENTRIES = 150;
const MAX_HTTP_RESPONSE_CHARS = 12_000;
const MAX_CONTEXT_CHARS = 14_000; // ~3,500 tokens — stays safely under Groq free TPM limits
const MAX_PER_STEP_CONTEXT_CHARS = 3_800;
const GITHUB_CACHE_TTL_SECONDS = 600; // 10 min free edge cache via caches.default
const MAX_LLM_RETRIES = 2;
const MAX_RETRY_WAIT_MS = 20_000;

export const TOOLS = [
  {
    name: 'calculator',
    description: 'Evaluates arithmetic expressions safely using a recursive-descent parser (no eval or code execution).',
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
    safetyNote: 'Blocks localhost, private IPs, metadata hosts, credentials, redirects, and domains outside the allowlist.',
    inputSchema: [
      { name: 'url', type: 'string', description: 'HTTPS/HTTP URL on an allowlisted domain', required: true },
      { name: 'timeoutSeconds', type: 'number', description: 'Request timeout (1-20 seconds)', required: false, defaultValue: 10 },
    ],
  },
  {
    name: 'github_repo',
    description: 'Retrieves real repository metadata, languages, and README excerpt via the official GitHub REST API.',
    category: 'integration',
    sensitive: false,
    safetyNote: 'Read-only requests to api.github.com. Uses optional GITHUB_TOKEN secret. Fails honestly on API errors.',
    inputSchema: [
      { name: 'repoUrl', type: 'string', description: 'GitHub URL (https://github.com/owner/repo) or owner/repo', required: true },
      { name: 'includeReadme', type: 'boolean', description: 'Include decoded README excerpt', required: false, defaultValue: true },
      { name: 'includeLanguages', type: 'boolean', description: 'Include language byte breakdown', required: false, defaultValue: true },
    ],
  },
  {
    name: 'github_tree',
    description: 'Retrieves the actual repository file tree via the official GitHub Git Trees REST API.',
    category: 'integration',
    sensitive: false,
    safetyNote: 'Read-only api.github.com request. Caps entries to prevent excessive token usage.',
    inputSchema: [
      { name: 'repoUrl', type: 'string', description: 'GitHub URL or owner/repo', required: true },
      { name: 'branch', type: 'string', description: 'Branch name (defaults to repository default_branch)', required: false },
      { name: 'maxEntries', type: 'number', description: 'Max file entries to return (1-200)', required: false, defaultValue: 100 },
      { name: 'includeBlobsOnly', type: 'boolean', description: 'Return only files (blobs), excluding directories', required: false, defaultValue: true },
    ],
  },
  {
    name: 'github_file',
    description: 'Reads the actual text content of a single file from a GitHub repository via the official Contents API.',
    category: 'integration',
    sensitive: false,
    safetyNote: 'Read-only api.github.com request. Rejects binary/oversized payloads and caps decoded size.',
    inputSchema: [
      { name: 'repoUrl', type: 'string', description: 'GitHub URL or owner/repo', required: true },
      { name: 'path', type: 'string', description: 'File path relative to repository root (e.g. Interpreter.java)', required: true },
      { name: 'ref', type: 'string', description: 'Optional branch, tag, or commit SHA', required: false },
      { name: 'maxBytes', type: 'number', description: 'Max UTF-8 characters returned (default 24000, max 100000)', required: false, defaultValue: DEFAULT_FILE_BYTES },
    ],
  },
  {
    name: 'github_commits',
    description: 'Retrieves recent commit history for a GitHub repository via the official Commits API.',
    category: 'integration',
    sensitive: false,
    safetyNote: 'Read-only api.github.com request. Supports optional ref and bounded perPage limit.',
    inputSchema: [
      { name: 'repoUrl', type: 'string', description: 'GitHub URL or owner/repo', required: true },
      { name: 'perPage', type: 'number', description: 'Number of commits (1-30)', required: false, defaultValue: 10 },
      { name: 'ref', type: 'string', description: 'Optional branch, tag, or SHA', required: false },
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

// Lazy per-isolate state (Workers forbid crypto.randomUUID / time in global scope)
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

  return {
    agents: [
      {
        id: analystId,
        name: 'Repository Analyst',
        description: 'Inspects real GitHub repositories (metadata, file tree, source files, commits) using registered tools and produces evidence-grounded engineering audits.',
        systemPrompt: 'You are a principal software architect performing a deep engineering audit. Use permitted GitHub tools to inspect actual source files before making claims. Reference real file paths, classes, methods, and observed behavior. Never invent findings.',
        modelName: 'auto',
        maxSteps: 8,
        maxDurationSeconds: 90,
        maxRetries: 2,
        tokenBudget: 16000,
        allowedTools: ['github_repo', 'github_tree', 'github_file', 'github_commits', 'text_json', 'datetime', 'workflow_log'],
        active: true,
        createdBy: 'system',
        createdAt: ts,
        updatedAt: ts,
      },
      {
        id: opsId,
        name: 'Operations Assistant',
        description: 'Runs safe utility calculations, timestamp checks, allowlisted HTTP probes, and structured logs.',
        systemPrompt: 'Validate all tool arguments, respect bounded execution limits, and return concise grounded results.',
        modelName: 'auto',
        maxSteps: 5,
        maxDurationSeconds: 60,
        maxRetries: 1,
        tokenBudget: 6000,
        allowedTools: ['calculator', 'datetime', 'http_get', 'text_json', 'workflow_log'],
        active: true,
        createdBy: 'system',
        createdAt: ts,
        updatedAt: ts,
      },
    ],
    workflows: [
      {
        id: 'wf-filza-audit',
        name: 'Filza Interpreter — Deep Engineering Audit',
        description: 'Retrieves real repository metadata, file tree, Interpreter.java, Main.java, Value.java, ReadMe.txt, and First.flz from GitHub, then executes a real LLM deep engineering audit grounded in the retrieved source code.',
        triggerType: 'MANUAL',
        triggerConfig: {},
        defaultInput: { repo_url: 'https://github.com/Peshimam-Ashar-Mohammed/Filza-Interpreter' },
        status: 'ACTIVE',
        version: 1,
        demo: true,
        createdBy: 'system',
        createdAt: ts,
        updatedAt: ts,
        steps: [
          {
            id: 'fetch_metadata',
            name: 'Fetch Repository Metadata',
            type: 'TOOL_CALL',
            toolName: 'github_repo',
            config: { repoUrl: '{{input.repo_url}}', includeReadme: false, includeLanguages: true },
            maxRetries: 0,
            requireApproval: false,
            description: 'Retrieves metadata, stars, branch, and languages (edge-cached 10 min to preserve quota).',
          },
          {
            id: 'fetch_tree',
            name: 'Fetch Repository File Tree',
            type: 'TOOL_CALL',
            toolName: 'github_tree',
            config: { repoUrl: '{{input.repo_url}}', branch: '{{steps.fetch_metadata.output.defaultBranch}}', maxEntries: 80, includeBlobsOnly: true },
            maxRetries: 0,
            requireApproval: false,
            description: 'Lists actual repository files via GitHub Git Trees API.',
          },
          {
            id: 'read_interpreter',
            name: 'Read Interpreter.java',
            type: 'TOOL_CALL',
            toolName: 'github_file',
            config: { repoUrl: '{{input.repo_url}}', path: 'Interpreter.java', maxBytes: 18000 },
            maxRetries: 0,
            requireApproval: false,
            description: 'Reads actual Interpreter.java source code (uses raw CDN fallback if API is rate-limited).',
          },
          {
            id: 'read_main',
            name: 'Read Main.java',
            type: 'TOOL_CALL',
            toolName: 'github_file',
            config: { repoUrl: '{{input.repo_url}}', path: 'Main.java', maxBytes: 10000 },
            maxRetries: 0,
            requireApproval: false,
            description: 'Reads actual Main.java entrypoint source code.',
          },
          {
            id: 'read_value',
            name: 'Read Value.java',
            type: 'TOOL_CALL',
            toolName: 'github_file',
            config: { repoUrl: '{{input.repo_url}}', path: 'Value.java', maxBytes: 10000 },
            maxRetries: 0,
            requireApproval: false,
            description: 'Reads actual Value.java runtime value representation.',
          },
          {
            id: 'read_readme',
            name: 'Read ReadMe.txt',
            type: 'TOOL_CALL',
            toolName: 'github_file',
            config: { repoUrl: '{{input.repo_url}}', path: 'ReadMe.txt', maxBytes: 8000 },
            maxRetries: 0,
            requireApproval: false,
            description: 'Reads repository documentation.',
          },
          {
            id: 'read_sample',
            name: 'Read Sample Script (First.flz)',
            type: 'TOOL_CALL',
            toolName: 'github_file',
            config: { repoUrl: '{{input.repo_url}}', path: 'First.flz', maxBytes: 6000 },
            maxRetries: 0,
            requireApproval: false,
            description: 'Reads sample Filza source file.',
          },
          {
            id: 'agent_audit',
            name: 'Agent Deep Code Review',
            type: 'AGENT_TASK',
            agentId: analystId,
            prompt: 'Perform a deep engineering review of {{steps.fetch_metadata.output.fullName}} ({{input.repo_url}}). Examine language design, interpreter architecture, runtime values (Value.java), parsing and evaluation (Interpreter.java, Main.java), sample script (First.flz), documentation (ReadMe.txt), error handling, maintainability, testing gaps, and concrete improvement opportunities. Cite actual filenames and method names directly from the retrieved source code. You may call github_commits if commit history adds context. Never invent findings.',
            config: {},
            maxRetries: 1,
            requireApproval: false,
            description: 'Runs bounded tool-assisted agent analysis grounded in actual retrieved source files.',
          },
          {
            id: 'generate_report',
            name: 'Generate Structured Engineering Audit Report',
            type: 'REPORT_GENERATOR',
            prompt: 'Using ONLY the retrieved source code and agent analysis for {{steps.fetch_metadata.output.fullName}}, produce a structured JSON engineering audit report with keys: title, executiveSummary, repository, metrics, techStack, keyFindings (specific observations referencing actual files and methods across language design, architecture, runtime values, parsing/evaluation, error handling, maintainability, and testing), recommendations (prioritized concrete improvements), generatedAt.',
            config: {},
            maxRetries: 1,
            requireApproval: false,
            description: 'Generates and validates the final structured audit report using the configured real LLM provider.',
          },
          {
            id: 'audit_log',
            name: 'Log Audit Completion',
            type: 'TOOL_CALL',
            toolName: 'workflow_log',
            config: {
              level: 'INFO',
              tag: 'filza-audit',
              message: 'Completed engineering audit for {{steps.fetch_metadata.output.fullName}}',
            },
            maxRetries: 0,
            requireApproval: false,
            description: 'Records structured completion log.',
          },
        ],
      },
      {
        id: 'wf-approval-gate',
        name: 'Production Change Gate (Human Approval)',
        description: 'Calculates deployment cost with a safe parser and pauses for explicit human approval before proceeding.',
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
        id: 'wf-branch-router',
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
      { id: uid(), actor: 'system', action: 'EDGE_INITIALIZED', resourceType: 'SYSTEM', resourceId: 'cloudflare-workers', detailsJson: '{}', createdAt: ts },
    ],
  };
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function truncate(str, max) {
  const s = String(str ?? '');
  return s.length > max ? `${s.slice(0, max)}\n...[truncated ${s.length - max} chars]` : s;
}

export function interpolate(str, input, outputs) {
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

export function interpolateObj(obj, input, outputs) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (typeof v === 'string') {
      out[k] = interpolate(v, input, outputs);
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = interpolateObj(v, input, outputs);
    } else {
      out[k] = v;
    }
  }
  return out;
}

// Safe recursive-descent arithmetic parser (no eval / Function)
export function evalMath(expr) {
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

export function evalCondition(raw, input, outputs) {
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

export function parseGitHub(raw) {
  const v = String(raw || '').trim();
  if (!v) throw new Error('GitHub repository URL or owner/repo is required');
  let path;
  if (v.startsWith('http://') || v.startsWith('https://')) {
    const u = new URL(v);
    const host = u.hostname.toLowerCase();
    if (!['github.com', 'www.github.com', 'api.github.com'].includes(host)) {
      throw new Error('Only github.com repository URLs are accepted');
    }
    path = u.pathname.replace(/^\/repos\//, '');
  } else {
    path = v;
  }
  const parts = path.replace(/^\/+|\/+$/g, '').replace(/\.git$/, '').split('/');
  if (parts.length < 2 || !/^[A-Za-z0-9_.-]+$/.test(parts[0]) || !/^[A-Za-z0-9_.-]+$/.test(parts[1])) {
    throw new Error("Expected format 'owner/repo' or 'https://github.com/owner/repo'");
  }
  return [parts[0], parts[1]];
}

function decodeBase64Utf8(b64) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

function ghHeaders(env) {
  const h = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'AgentForge/0.2',
  };
  if (env?.GITHUB_TOKEN && String(env.GITHUB_TOKEN).trim()) {
    h.Authorization = `Bearer ${String(env.GITHUB_TOKEN).trim()}`;
  }
  return h;
}

// In-memory + Cloudflare caches.default (FREE) cache for public GitHub responses
const _ghMemCache = new Map();

function isRateLimitError(msg) {
  return /rate limit|HTTP 429|HTTP 403/i.test(String(msg || ''));
}

async function fetchGitHubJson(url, env, timeoutMs = 15000) {
  const hasToken = Boolean(env?.GITHUB_TOKEN && String(env.GITHUB_TOKEN).trim());
  const cacheKey = url;

  // Check in-memory cache first (unauthenticated public calls only)
  if (!hasToken) {
    const cached = _ghMemCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }
    try {
      if (typeof caches !== 'undefined' && caches.default) {
        const edgeHit = await caches.default.match(cacheKey);
        if (edgeHit) {
          const data = await edgeHit.json();
          _ghMemCache.set(cacheKey, { data, expiresAt: Date.now() + GITHUB_CACHE_TTL_SECONDS * 1000 });
          return data;
        }
      }
    } catch { /* ignore cache API unavailability in Node tests */ }
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: ghHeaders(env), signal: ctrl.signal });
    if (r.status === 403 || r.status === 429) {
      const remaining = r.headers.get('x-ratelimit-remaining');
      if (remaining === '0' || r.status === 429) {
        const reset = r.headers.get('x-ratelimit-reset');
        throw new Error(`GitHub API rate limit exceeded (reset=${reset || 'unknown'}). Add a free read-only GitHub token in Settings for 5,000 req/hr.`);
      }
    }
    if (!r.ok) {
      let msg = `GitHub API HTTP ${r.status}`;
      try {
        const err = await r.json();
        if (err?.message) msg = `GitHub API HTTP ${r.status}: ${err.message}`;
      } catch { /* ignore */ }
      throw new Error(msg);
    }
    const data = await r.json();
    if (!hasToken) {
      _ghMemCache.set(cacheKey, { data, expiresAt: Date.now() + GITHUB_CACHE_TTL_SECONDS * 1000 });
      try {
        if (typeof caches !== 'undefined' && caches.default) {
          await caches.default.put(cacheKey, new Response(JSON.stringify(data), {
            headers: {
              'Content-Type': 'application/json',
              'Cache-Control': `public, max-age=${GITHUB_CACHE_TTL_SECONDS}`,
            },
          }));
        }
      } catch { /* ignore cache write failures */ }
    }
    return data;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error(`GitHub API request timed out after ${timeoutMs}ms`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchGitHubRawText(owner, repo, ref, relPath, timeoutMs = 15000) {
  const encodedPath = relPath.split('/').map(encodeURIComponent).join('/');
  const branch = ref && String(ref).trim() ? encodeURIComponent(String(ref).trim()) : 'HEAD';
  const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${encodedPath}`;

  const cached = _ghMemCache.get(rawUrl);
  if (cached && cached.expiresAt > Date.now()) {
    return { url: rawUrl, text: cached.data };
  }
  try {
    if (typeof caches !== 'undefined' && caches.default) {
      const edgeHit = await caches.default.match(rawUrl);
      if (edgeHit) {
        const text = await edgeHit.text();
        _ghMemCache.set(rawUrl, { data: text, expiresAt: Date.now() + GITHUB_CACHE_TTL_SECONDS * 1000 });
        return { url: rawUrl, text };
      }
    }
  } catch { /* ignore */ }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(rawUrl, { headers: { 'User-Agent': 'AgentForge/0.2' }, signal: ctrl.signal });
    if (!r.ok) {
      throw new Error(`raw.githubusercontent.com HTTP ${r.status} for '${relPath}'`);
    }
    const text = await r.text();
    _ghMemCache.set(rawUrl, { data: text, expiresAt: Date.now() + GITHUB_CACHE_TTL_SECONDS * 1000 });
    try {
      if (typeof caches !== 'undefined' && caches.default) {
        await caches.default.put(rawUrl, new Response(text, {
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': `public, max-age=${GITHUB_CACHE_TTL_SECONDS}`,
          },
        }));
      }
    } catch { /* ignore */ }
    return { url: rawUrl, text };
  } finally {
    clearTimeout(timer);
  }
}

export function resolveLlmConfig(env = {}) {
  const configuredMode = String(env.LLM_PROVIDER || 'auto').trim().toLowerCase();
  const apiKey = env.LLM_API_KEY ? String(env.LLM_API_KEY).trim() : '';
  const hasApiKey = apiKey.length > 0;
  const baseUrl = String(env.LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = String(env.LLM_MODEL || 'gpt-4o-mini').trim();
  const timeoutSeconds = Math.max(5, Math.min(120, Number(env.LLM_TIMEOUT_SECONDS || 45)));

  if (configuredMode === 'mock' || configuredMode === 'mock-edge') {
    return { mode: 'mock', configuredMode, providerName: 'mock-edge', model: 'mock-edge-v1', baseUrl, apiKey: '', hasApiKey, timeoutSeconds, isMock: true };
  }
  if (configuredMode === 'openai' || configuredMode === 'openai-compatible') {
    if (!hasApiKey) {
      return { mode: 'error', configuredMode, providerName: 'openai-compatible', model, baseUrl, apiKey: '', hasApiKey: false, timeoutSeconds, isMock: false, error: 'LLM_PROVIDER is set to openai, but LLM_API_KEY secret is not configured.' };
    }
    return { mode: 'openai', configuredMode, providerName: 'openai-compatible', model, baseUrl, apiKey, hasApiKey: true, timeoutSeconds, isMock: false };
  }
  // auto mode: use real OpenAI-compatible provider whenever key is present; otherwise explicit mock-edge
  if (hasApiKey) {
    return { mode: 'openai', configuredMode, providerName: 'openai-compatible', model, baseUrl, apiKey, hasApiKey: true, timeoutSeconds, isMock: false };
  }
  return { mode: 'mock', configuredMode, providerName: 'mock-edge', model: 'mock-edge-v1', baseUrl, apiKey: '', hasApiKey: false, timeoutSeconds, isMock: true };
}

export function validateLlmBaseUrl(rawUrl) {
  const u = new URL(String(rawUrl || 'https://api.openai.com/v1').trim());
  const host = u.hostname.toLowerCase();
  if (u.protocol !== 'https:') {
    throw new Error('BYOK LLM Base URL must use HTTPS.');
  }
  if (u.username || u.password) {
    throw new Error('LLM Base URL must not contain credentials.');
  }
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host === 'metadata.google.internal' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    throw new Error(`Blocked unsafe LLM Base URL host: ${host}`);
  }
  return u.toString().replace(/\/+$/, '');
}

function withByokEnv(request, baseEnv = {}) {
  const apiKey = request.headers.get('X-AgentForge-LLM-Api-Key');
  const baseUrl = request.headers.get('X-AgentForge-LLM-Base-Url');
  const model = request.headers.get('X-AgentForge-LLM-Model');
  const provider = request.headers.get('X-AgentForge-LLM-Provider');
  const ghToken = request.headers.get('X-AgentForge-GitHub-Token');

  const merged = { ...baseEnv };
  if (apiKey && apiKey.trim()) {
    merged.LLM_API_KEY = apiKey.trim();
    merged.LLM_PROVIDER = provider && provider.trim() ? provider.trim() : 'openai';
    if (baseUrl && baseUrl.trim()) {
      merged.LLM_BASE_URL = validateLlmBaseUrl(baseUrl.trim());
    }
    if (model && model.trim()) {
      merged.LLM_MODEL = model.trim();
    }
  } else if (provider && provider.trim().toLowerCase() === 'mock') {
    merged.LLM_PROVIDER = 'mock';
  }
  if (ghToken && ghToken.trim()) {
    merged.GITHUB_TOKEN = ghToken.trim();
  }
  return merged;
}

function buildOpenAiTools(toolDefs) {
  return (toolDefs || []).map((t) => {
    const properties = {};
    const required = [];
    for (const f of t.inputSchema || []) {
      const jsonType = f.type === 'number' ? 'number' : f.type === 'boolean' ? 'boolean' : 'string';
      properties[f.name] = { type: jsonType, description: f.description || '' };
      if (f.required) required.push(f.name);
    }
    return {
      type: 'function',
      function: {
        name: t.name,
        description: t.description || '',
        parameters: { type: 'object', properties, required },
      },
    };
  });
}

function parseRetryWaitMs(resp, detailText) {
  const header = resp.headers?.get?.('retry-after');
  if (header) {
    const secs = Number(header);
    if (Number.isFinite(secs) && secs > 0) return Math.min(MAX_RETRY_WAIT_MS, Math.ceil(secs * 1000) + 250);
  }
  const match = String(detailText || '').match(/try again in\s+([\d.]+)\s*(ms|s)/i);
  if (match) {
    const val = Number(match[1]);
    const ms = match[2].toLowerCase() === 'ms' ? val : val * 1000;
    if (Number.isFinite(ms) && ms > 0) return Math.min(MAX_RETRY_WAIT_MS, Math.ceil(ms) + 250);
  }
  return 2500;
}

export async function callOpenAiCompatible({ config, systemPrompt, messages, tools, maxTokens = 1400, modelOverride }) {
  if (!config.hasApiKey) {
    throw new Error('OpenAI-compatible provider requires LLM_API_KEY secret.');
  }
  const model = modelOverride && modelOverride !== 'auto' ? modelOverride : config.model;
  const payload = {
    model,
    messages: [
      ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
      ...messages,
    ],
    temperature: 0.2,
    max_tokens: Math.max(128, Math.min(3000, maxTokens)),
  };
  if (tools && tools.length > 0) {
    payload.tools = buildOpenAiTools(tools);
    payload.tool_choice = 'auto';
  }

  for (let attempt = 0; attempt <= MAX_LLM_RETRIES; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), config.timeoutSeconds * 1000);
    try {
      const resp = await fetch(`${config.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
      if (!resp.ok) {
        let detail = '';
        try {
          const errBody = await resp.json();
          detail = errBody?.error?.message || '';
        } catch { /* ignore */ }
        if (resp.status === 401 || resp.status === 403) {
          throw new Error(`LLM authentication failed (HTTP ${resp.status}). Verify LLM_API_KEY.${detail ? ' ' + detail : ''}`);
        }
        if (resp.status === 429 && attempt < MAX_LLM_RETRIES) {
          const waitMs = parseRetryWaitMs(resp, detail);
          await new Promise((r) => setTimeout(r, waitMs));
          continue;
        }
        if (resp.status === 429) {
          throw new Error(`LLM rate limit exceeded (HTTP 429). Try Groq 'llama-3.1-8b-instant' for higher free TPM or wait a moment.${detail ? ' ' + detail : ''}`);
        }
        if (resp.status >= 500 && attempt < MAX_LLM_RETRIES) {
          await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
          continue;
        }
        throw new Error(`LLM provider returned HTTP ${resp.status}.${detail ? ' ' + detail : ''}`);
      }
      const data = await resp.json();
      const choice = data?.choices?.[0];
      if (!choice?.message) {
        throw new Error('LLM provider returned empty choices array.');
      }
      const msg = choice.message;
      const rawToolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
      const parsedCalls = [];
      for (const tc of rawToolCalls) {
        const name = tc?.function?.name;
        if (!name) continue;
        let args = {};
        try {
          args = typeof tc.function.arguments === 'string' ? JSON.parse(tc.function.arguments || '{}') : (tc.function.arguments || {});
        } catch {
          args = {};
        }
        parsedCalls.push({ id: tc.id || uid(), name, arguments: args });
      }

      const usage = data.usage || {};
      const promptTokens = Number(usage.prompt_tokens || 0);
      const completionTokens = Number(usage.completion_tokens || 0);
      const totalTokens = Number(usage.total_tokens || promptTokens + completionTokens);

      return {
        provider: 'openai-compatible',
        model: data.model || model,
        content: typeof msg.content === 'string' ? msg.content : '',
        toolCalls: parsedCalls,
        promptTokens,
        completionTokens,
        totalTokens,
        finishReason: choice.finish_reason || 'stop',
      };
    } catch (e) {
      if (e.name === 'AbortError') {
        throw new Error(`LLM request timed out after ${config.timeoutSeconds}s`);
      }
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
}

export async function execTool(name, args = {}, env = {}) {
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
      if (u.username || u.password) throw new Error('URLs containing credentials are not permitted');
      if (!SAFE_DOMAINS.some((d) => host === d || host.endsWith('.' + d))) {
        throw new Error(`Host '${host}' is not in the configured safe domain allowlist: ${SAFE_DOMAINS.join(', ')}`);
      }
      const timeoutMs = Math.max(1, Math.min(20, Number(args.timeoutSeconds || 10))) * 1000;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const r = await fetch(u.toString(), { headers: { 'User-Agent': 'AgentForge/0.2' }, redirect: 'manual', signal: ctrl.signal });
        const rawBody = await r.text();
        const truncated = rawBody.length > MAX_HTTP_RESPONSE_CHARS;
        output = {
          url: u.toString(),
          statusCode: r.status,
          contentType: r.headers.get('content-type') || 'unknown',
          bodyLength: rawBody.length,
          truncated,
          body: truncated ? rawBody.slice(0, MAX_HTTP_RESPONSE_CHARS) : rawBody,
        };
      } finally {
        clearTimeout(timer);
      }
    } else if (name === 'github_repo') {
      const [owner, repo] = parseGitHub(args.repoUrl);
      try {
        const d = await fetchGitHubJson(`https://api.github.com/repos/${owner}/${repo}`, env);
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
          topics: d.topics || [],
          license: d.license?.spdx_id || d.license?.name || 'None',
          sizeKb: d.size || 0,
          updatedAt: d.updated_at || '',
          pushedAt: d.pushed_at || '',
        };
        if (args.includeLanguages !== false) {
          try {
            output.languages = await fetchGitHubJson(`https://api.github.com/repos/${owner}/${repo}/languages`, env);
          } catch {
            output.languages = {};
          }
        }
        if (args.includeReadme !== false) {
          try {
            const rm = await fetchGitHubJson(`https://api.github.com/repos/${owner}/${repo}/readme`, env);
            if (rm?.content) {
              output.readmeExcerpt = truncate(decodeBase64Utf8(rm.content), 3000);
            }
          } catch {
            output.readmeExcerpt = '';
          }
        }
      } catch (err) {
        // Honest partial metadata fallback on REST API rate limit only (allows raw CDN file reads to proceed!)
        if (isRateLimitError(err.message) && args.allowRateLimitContinue !== false) {
          output = {
            source: 'github_rate_limited_stub',
            rateLimited: true,
            note: err.message,
            fullName: `${owner}/${repo}`,
            owner,
            name: repo,
            htmlUrl: `https://github.com/${owner}/${repo}`,
            defaultBranch: 'main',
            description: 'REST API metadata unavailable due to rate limit; source files will still be fetched directly via raw.githubusercontent.com.',
          };
        } else {
          throw err;
        }
      }
    } else if (name === 'github_tree') {
      const [owner, repo] = parseGitHub(args.repoUrl);
      let branch = args.branch ? String(args.branch).trim() : '';
      try {
        if (!branch) {
          const meta = await fetchGitHubJson(`https://api.github.com/repos/${owner}/${repo}`, env);
          branch = meta.default_branch || 'main';
        }
        const treeResp = await fetchGitHubJson(`https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`, env);
        const blobsOnly = args.includeBlobsOnly !== false;
        const maxEntries = Math.max(1, Math.min(MAX_TREE_ENTRIES, Number(args.maxEntries || 100)));
        const filtered = (treeResp.tree || []).filter((item) => !blobsOnly || item.type === 'blob');
        const truncated = filtered.length > maxEntries || Boolean(treeResp.truncated);
        output = {
          source: 'github_api',
          fullName: `${owner}/${repo}`,
          branch,
          totalEntries: filtered.length,
          truncated,
          files: filtered.slice(0, maxEntries).map((item) => ({ path: item.path, type: item.type, size: item.size || 0 })),
        };
      } catch (err) {
        if (isRateLimitError(err.message) && args.allowRateLimitContinue !== false) {
          output = {
            source: 'github_rate_limited_stub',
            rateLimited: true,
            note: err.message,
            fullName: `${owner}/${repo}`,
            branch: branch || 'main',
            totalEntries: 0,
            truncated: true,
            files: [],
          };
        } else {
          throw err;
        }
      }
    } else if (name === 'github_file') {
      const [owner, repo] = parseGitHub(args.repoUrl);
      const relPath = String(args.path || '').trim().replace(/^\/+/, '');
      if (!relPath) throw new Error("Missing required argument 'path'");
      if (relPath.includes('..')) throw new Error('Invalid file path (path traversal rejected)');
      const maxBytes = Math.max(500, Math.min(MAX_FILE_BYTES, Number(args.maxBytes || DEFAULT_FILE_BYTES)));
      const hasToken = Boolean(env?.GITHUB_TOKEN && String(env.GITHUB_TOKEN).trim());

      // When no GITHUB_TOKEN is configured, use raw.githubusercontent.com CDN first (zero 60/hr API limit!)
      if (!hasToken) {
        try {
          const raw = await fetchGitHubRawText(owner, repo, args.ref, relPath);
          const truncated = raw.text.length > maxBytes;
          output = {
            source: 'github_raw_cdn',
            fullName: `${owner}/${repo}`,
            path: relPath,
            size: raw.text.length,
            truncated,
            content: truncated ? `${raw.text.slice(0, maxBytes)}\n...[truncated]` : raw.text,
          };
          return { toolName: name, success: true, output, error: null, durationMs: Date.now() - t0 };
        } catch {
          // Fall through to REST Contents API (handles private repos or edge cases)
        }
      }

      const encodedPath = relPath.split('/').map(encodeURIComponent).join('/');
      const qs = args.ref ? `?ref=${encodeURIComponent(String(args.ref).trim())}` : '';
      try {
        const data = await fetchGitHubJson(`https://api.github.com/repos/${owner}/${repo}/contents/${encodedPath}${qs}`, env);
        if (Array.isArray(data)) {
          throw new Error(`Path '${relPath}' is a directory. Use github_tree to list files.`);
        }
        if (data.encoding !== 'base64' || !data.content) {
          throw new Error(`File '${relPath}' could not be decoded as UTF-8 text (size=${data.size || 0}).`);
        }
        const decoded = decodeBase64Utf8(data.content);
        const truncated = decoded.length > maxBytes;
        output = {
          source: 'github_api',
          fullName: `${owner}/${repo}`,
          path: data.path,
          sha: data.sha,
          size: data.size,
          truncated,
          content: truncated ? `${decoded.slice(0, maxBytes)}\n...[truncated]` : decoded,
        };
      } catch (err) {
        if (isRateLimitError(err.message)) {
          const raw = await fetchGitHubRawText(owner, repo, args.ref, relPath);
          const truncated = raw.text.length > maxBytes;
          output = {
            source: 'github_raw_cdn',
            fullName: `${owner}/${repo}`,
            path: relPath,
            size: raw.text.length,
            truncated,
            content: truncated ? `${raw.text.slice(0, maxBytes)}\n...[truncated]` : raw.text,
          };
        } else {
          throw err;
        }
      }
    } else if (name === 'github_commits') {
      const [owner, repo] = parseGitHub(args.repoUrl);
      const perPage = Math.max(1, Math.min(30, Number(args.perPage || 10)));
      const qs = new URLSearchParams({ per_page: String(perPage) });
      if (args.ref) qs.set('sha', String(args.ref).trim());
      const list = await fetchGitHubJson(`https://api.github.com/repos/${owner}/${repo}/commits?${qs}`, env);
      output = {
        source: 'github_api',
        fullName: `${owner}/${repo}`,
        count: list.length,
        commits: list.map((c) => ({
          sha: String(c.sha || '').slice(0, 7),
          message: String(c.commit?.message || '').split('\n')[0],
          author: c.commit?.author?.name || c.author?.login || 'unknown',
          date: c.commit?.author?.date || '',
        })),
      };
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
      output = { logged: true, level: String(args.level || 'INFO').toUpperCase(), tag: args.tag || 'workflow', message: truncate(args.message, 1000), timestamp: nowIso() };
    } else {
      throw new Error(`Unknown tool: ${name}`);
    }
    return { toolName: name, success: true, output, error: null, durationMs: Date.now() - t0 };
  } catch (e) {
    return { toolName: name, success: false, output: {}, error: String(e.message || e), durationMs: Date.now() - t0 };
  }
}

function buildStepContextSummary(stepOutputs, options = {}) {
  const { preferAiSummary = false } = options;
  const entries = Object.entries(stepOutputs || {});
  const sections = [];

  // When generating the final report, if an AGENT_TASK/LLM_PROMPT already synthesized findings,
  // send that synthesis + compact metadata only so we don't double-send giant source files (saves ~50% TPM!).
  const hasSynthesis = preferAiSummary && entries.some(([, o]) => o && (typeof o.answer === 'string' || typeof o.response === 'string') && !o.mockMode);

  for (const [stepId, out] of entries) {
    const compact = out && typeof out === 'object' ? { ...out } : out;
    if (compact && typeof compact === 'object') {
      delete compact.trace;
      if (compact.rateLimited) compact.skippedDueToRateLimit = true;
      if (hasSynthesis && typeof compact.content === 'string' && compact.content.length > 400) {
        compact.content = `[Already analyzed by prior agent step; ${compact.content.length} chars omitted to conserve API quota]`;
      }
    }
    const serialized = JSON.stringify(compact);
    sections.push(`--- Step '${stepId}' output ---\n${truncate(serialized, MAX_PER_STEP_CONTEXT_CHARS)}`);
  }
  return truncate(sections.join('\n\n'), MAX_CONTEXT_CHARS);
}

async function runAgentLoop({ exec, stepDef, agent, taskPrompt, input, stepOutputs, env, toolCalls }) {
  const config = resolveLlmConfig(env);
  if (config.mode === 'error') {
    throw new Error(config.error);
  }

  const maxSteps = Math.max(1, Math.min(12, Number(agent.maxSteps || 6)));
  const maxDurationMs = Math.max(5, Number(agent.maxDurationSeconds || 90)) * 1000;
  const maxRetries = Math.max(0, Math.min(3, Number(agent.maxRetries || 1)));
  const tokenBudget = Math.max(200, Number(agent.tokenBudget || 12000));
  const allowedNames = new Set(agent.allowedTools || []);
  const allowedTools = TOOLS.filter((t) => allowedNames.has(t.name));

  const contextSummary = buildStepContextSummary(stepOutputs);
  const startTime = Date.now();
  const trace = [];
  const seenSignatures = new Set();
  let totalTokens = 0;

  // Honest mock path — NEVER pretend real source-code reasoning occurred
  if (config.isMock) {
    return {
      isMock: true,
      provider: 'mock-edge',
      model: config.model,
      stopReason: 'MOCK_MODE',
      iterations: 1,
      tokensUsed: 0,
      durationMs: Date.now() - startTime,
      answer: `[MOCK MODE — No real LLM API key configured]\n\nTask received:\n${taskPrompt}\n\nPrior step evidence keys: ${Object.keys(stepOutputs).join(', ') || 'none'}.\n\nTo run genuine AI source-code analysis, configure LLM_API_KEY (and optionally LLM_BASE_URL, LLM_MODEL) as Cloudflare Worker secrets and re-run this workflow.`,
      trace: [{ iteration: 1, decision: 'mock_placeholder', note: 'LLM_API_KEY not configured' }],
    };
  }

  const messages = [
    {
      role: 'user',
      content: [
        `TASK:\n${taskPrompt}`,
        `WORKFLOW INPUT JSON:\n${JSON.stringify(input || {}, null, 2)}`,
        contextSummary ? `PREVIOUS STEP OUTPUTS:\n${contextSummary}` : '',
        `CONSTRAINTS: maxSteps=${maxSteps}, tokenBudget=${tokenBudget}. Ground every claim in retrieved evidence. Do not invent facts or method names.`,
      ].filter(Boolean).join('\n\n'),
    },
  ];

  for (let iteration = 1; iteration <= maxSteps; iteration++) {
    if (exec.cancelRequested) {
      throw new Error('CANCELLED: Execution cancelled by user.');
    }
    if (Date.now() - startTime > maxDurationMs) {
      throw new Error(`TIMEOUT: Agent exceeded maxDurationSeconds (${agent.maxDurationSeconds || 90}s).`);
    }
    if (totalTokens >= tokenBudget) {
      throw new Error(`TOKEN_BUDGET_EXCEEDED: Agent reached token budget (${totalTokens}/${tokenBudget}).`);
    }

    const remainingTokens = Math.max(128, Math.min(1400, tokenBudget - totalTokens));
    const resp = await callOpenAiCompatible({
      config,
      systemPrompt: agent.systemPrompt || 'Use permitted tools to gather evidence and return a concise, factual engineering analysis.',
      messages,
      tools: allowedTools,
      maxTokens: remainingTokens,
      modelOverride: agent.modelName,
    });
    totalTokens += resp.totalTokens;

    if (!resp.toolCalls || resp.toolCalls.length === 0) {
      trace.push({ iteration, decision: 'final_answer', model: resp.model, tokens: resp.totalTokens, finishReason: resp.finishReason });
      return {
        isMock: false,
        provider: resp.provider,
        model: resp.model,
        stopReason: 'COMPLETED',
        iterations: iteration,
        tokensUsed: totalTokens,
        durationMs: Date.now() - startTime,
        answer: resp.content,
        trace,
      };
    }

    messages.push({
      role: 'assistant',
      content: resp.content || null,
      tool_calls: resp.toolCalls.map((tc) => ({
        id: tc.id,
        type: 'function',
        function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
      })),
    });

    for (const tc of resp.toolCalls) {
      const signature = `${tc.name}::${JSON.stringify(tc.arguments)}`;
      if (seenSignatures.has(signature)) {
        throw new Error(`LOOP_DETECTED: Agent repeated identical tool call '${tc.name}'.`);
      }
      seenSignatures.add(signature);

      if (!allowedNames.has(tc.name)) {
        const denied = `Tool '${tc.name}' is not authorized for agent '${agent.name}'.`;
        toolCalls.push({ id: uid(), executionId: exec.id, stepId: stepDef.id, toolName: tc.name, argumentsJson: JSON.stringify(tc.arguments), resultJson: null, status: 'ERROR', errorMessage: denied, durationMs: 0, iteration, createdAt: nowIso() });
        messages.push({ role: 'tool', tool_call_id: tc.id, content: `ERROR: ${denied}` });
        trace.push({ iteration, decision: 'tool_denied', tool: tc.name, error: denied });
        continue;
      }

      let toolRes = null;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        toolRes = await execTool(tc.name, tc.arguments, env);
        if (toolRes.success) break;
      }
      toolCalls.push({
        id: uid(),
        executionId: exec.id,
        stepId: stepDef.id,
        toolName: tc.name,
        argumentsJson: JSON.stringify(tc.arguments),
        resultJson: toolRes.success ? JSON.stringify(toolRes.output) : null,
        status: toolRes.success ? 'SUCCESS' : 'ERROR',
        errorMessage: toolRes.error,
        durationMs: toolRes.durationMs,
        iteration,
        createdAt: nowIso(),
      });
      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: truncate(toolRes.success ? JSON.stringify(toolRes.output) : `ERROR: ${toolRes.error}`, 6000),
      });
      trace.push({
        iteration,
        decision: 'tool_call',
        tool: tc.name,
        status: toolRes.success ? 'SUCCESS' : 'ERROR',
        durationMs: toolRes.durationMs,
        tokens: resp.totalTokens,
      });
    }
  }

  throw new Error(`MAX_STEPS_REACHED: Agent stopped after reaching maxSteps limit (${maxSteps}).`);
}

function validateAndParseReport(rawContent, ctx, provider, model) {
  let jsonStr = String(rawContent || '').trim();
  const fenced = jsonStr.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) jsonStr = fenced[1].trim();
  const start = jsonStr.indexOf('{');
  const end = jsonStr.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(jsonStr.slice(start, end + 1));
      parsed.title ||= `Engineering Report: ${ctx.fullName || ctx.repoUrl || 'Repository'}`;
      parsed.executiveSummary ||= String(rawContent).slice(0, 600);
      parsed.generatedAt ||= nowIso();
      parsed.provider ||= provider;
      parsed.model ||= model;
      parsed.dataSource ||= ctx.source || 'github_api';
      return parsed;
    } catch { /* fall through to text-preserving wrapper */ }
  }
  return {
    title: `Engineering Report: ${ctx.fullName || ctx.repoUrl || 'Repository'}`,
    executiveSummary: rawContent,
    generatedAt: nowIso(),
    provider,
    model,
    dataSource: ctx.source || 'github_api',
    keyFindings: ['Model returned unstructured prose; full analysis preserved in executiveSummary.'],
    recommendations: [],
  };
}

export async function runWorkflow(state, wf, input, actor, env = {}) {
  const llmCfg = resolveLlmConfig(env);
  const execId = uid();
  const startedAt = nowIso();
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
    llmProvider: llmCfg.providerName,
    llmModel: llmCfg.model,
    mockExecution: llmCfg.isMock,
    startedAt,
    finishedAt: null,
  };
  const execSteps = (wf.steps || []).map((s, idx) => ({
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
  state.auditLogs.unshift({
    id: uid(),
    actor,
    action: 'EXECUTION_STARTED',
    resourceType: 'WORKFLOW_EXECUTION',
    resourceId: execId,
    detailsJson: JSON.stringify({ workflowName: wf.name, provider: llmCfg.providerName, model: llmCfg.model }),
    createdAt: nowIso(),
  });

  await continueLoop(state, exec, wf, 0, env);
  return exec;
}

export async function continueLoop(state, exec, wf, startIdx, env = {}) {
  const execSteps = state.steps[exec.id];
  const toolCalls = state.toolCalls[exec.id];
  const input = JSON.parse(exec.inputJson || '{}');
  const stepOutputs = {};
  let lastOutput = {};
  let usedMockAi = false;

  for (const es of execSteps) {
    if (es.status === 'COMPLETED' && es.outputJson) {
      const parsed = JSON.parse(es.outputJson);
      stepOutputs[es.stepId] = parsed;
      lastOutput = parsed;
      if (parsed?.mockMode) usedMockAi = true;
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

    const maxAttempts = 1 + Math.max(0, Math.min(3, Number(def.maxRetries || 0)));
    let stepOut = null;
    let stepTokens = 0;
    let lastError = null;
    let resolvedInputRecord = {};

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      es.attemptCount = attempt;
      try {
        if (def.type === 'TOOL_CALL') {
          const resolvedConfig = interpolateObj(def.config || {}, input, stepOutputs);
          resolvedInputRecord = { toolName: def.toolName, arguments: resolvedConfig };
          const res = await execTool(def.toolName, resolvedConfig, env);
          toolCalls.push({
            id: uid(),
            executionId: exec.id,
            stepId: def.id,
            toolName: def.toolName,
            argumentsJson: JSON.stringify(resolvedConfig),
            resultJson: res.success ? JSON.stringify(res.output) : null,
            status: res.success ? 'SUCCESS' : 'ERROR',
            errorMessage: res.error,
            durationMs: res.durationMs,
            iteration: attempt,
            createdAt: nowIso(),
          });
          if (!res.success) throw new Error(res.error);
          stepOut = res.output;
        } else if (def.type === 'CONDITION') {
          const resolvedExpr = interpolate(String(def.condition || ''), input, stepOutputs);
          resolvedInputRecord = { condition: def.condition, evaluatedExpression: resolvedExpr };
          const matched = evalCondition(def.condition, input, stepOutputs);
          const target = matched ? def.nextStepOnTrue : def.nextStepOnFalse;
          stepOut = { expression: def.condition, evaluated: resolvedExpr, matched, branch: matched ? 'true' : 'false', nextStep: target || 'next_sequential' };
        } else if (def.type === 'LLM_PROMPT') {
          const llmCfg = resolveLlmConfig(env);
          if (llmCfg.mode === 'error') throw new Error(llmCfg.error);
          const resolvedPrompt = interpolate(def.prompt || '', input, stepOutputs);
          if (!resolvedPrompt.trim()) throw new Error('LLM_PROMPT step has an empty prompt.');
          const contextSummary = buildStepContextSummary(stepOutputs);
          resolvedInputRecord = {
            provider: llmCfg.providerName,
            model: llmCfg.model,
            prompt: resolvedPrompt,
            workflowInput: input,
            contextStepIds: Object.keys(stepOutputs),
          };
          if (llmCfg.isMock) {
            usedMockAi = true;
            stepOut = {
              mockMode: true,
              provider: llmCfg.providerName,
              model: llmCfg.model,
              response: `[MOCK MODE — No real LLM API key configured]\n\nResolved prompt:\n${resolvedPrompt}\n\nConfigure LLM_API_KEY (and optional LLM_BASE_URL, LLM_MODEL) as Worker secrets to execute this prompt with a real LLM.`,
              tokens: 0,
            };
          } else {
            const resp = await callOpenAiCompatible({
              config: llmCfg,
              systemPrompt: 'You are AgentForge, a rigorous technical engineering assistant. Answer strictly based on provided inputs and retrieved step outputs.',
              messages: [
                {
                  role: 'user',
                  content: [resolvedPrompt, contextSummary ? `\n\nPREVIOUS STEP OUTPUTS:\n${contextSummary}` : ''].join(''),
                },
              ],
              maxTokens: 1200,
            });
            stepTokens = resp.totalTokens;
            exec.llmProvider = resp.provider;
            exec.llmModel = resp.model;
            stepOut = { mockMode: false, provider: resp.provider, model: resp.model, response: resp.content, tokens: resp.totalTokens };
          }
        } else if (def.type === 'AGENT_TASK') {
          const agent = state.agents.find((a) => a.id === def.agentId) || state.agents[0];
          const resolvedPrompt = interpolate(def.prompt || '', input, stepOutputs);
          if (!resolvedPrompt.trim()) throw new Error('AGENT_TASK step has an empty prompt/objective.');
          resolvedInputRecord = {
            agentId: agent.id,
            agentName: agent.name,
            prompt: resolvedPrompt,
            workflowInput: input,
            contextStepIds: Object.keys(stepOutputs),
            allowedTools: agent.allowedTools,
            maxSteps: agent.maxSteps,
            tokenBudget: agent.tokenBudget,
          };
          const runRes = await runAgentLoop({ exec, stepDef: def, agent, taskPrompt: resolvedPrompt, input, stepOutputs, env, toolCalls });
          if (runRes.isMock) usedMockAi = true;
          else {
            exec.llmProvider = runRes.provider;
            exec.llmModel = runRes.model;
          }
          stepTokens = runRes.tokensUsed;
          stepOut = {
            mockMode: runRes.isMock,
            agentName: agent.name,
            provider: runRes.provider,
            model: runRes.model,
            iterations: runRes.iterations,
            stopReason: runRes.stopReason,
            tokens: runRes.tokensUsed,
            answer: runRes.answer,
            trace: runRes.trace,
          };
        } else if (def.type === 'REPORT_GENERATOR') {
          const llmCfg = resolveLlmConfig(env);
          if (llmCfg.mode === 'error') throw new Error(llmCfg.error);
          const resolvedPrompt = interpolate(def.prompt || 'Generate a validated structured JSON engineering report.', input, stepOutputs);
          const contextSummary = buildStepContextSummary(stepOutputs, { preferAiSummary: true });
          const repoMeta = stepOutputs.fetch_metadata || stepOutputs.fetch_repo || {};
          resolvedInputRecord = {
            provider: llmCfg.providerName,
            model: llmCfg.model,
            prompt: resolvedPrompt,
            contextStepIds: Object.keys(stepOutputs),
          };
          if (llmCfg.isMock) {
            usedMockAi = true;
            const report = {
              title: `[MOCK MODE] Unanalyzed Report Placeholder: ${repoMeta.fullName || input.repo_url || input.repoUrl || 'Repository'}`,
              generatedAt: nowIso(),
              provider: 'mock-edge',
              model: llmCfg.model,
              dataSource: repoMeta.source || 'none',
              executiveSummary: 'No real LLM API key (LLM_API_KEY) is configured on this Cloudflare Worker. Retrieved GitHub metadata and source files are preserved in the step timeline above, but NO AI code audit was generated.',
              metrics: repoMeta.stars !== undefined ? { stars: repoMeta.stars, forks: repoMeta.forks || 0, openIssues: repoMeta.openIssues || 0, healthAssessment: 'Metadata retrieved — LLM analysis pending' } : undefined,
              techStack: repoMeta.languages ? Object.keys(repoMeta.languages) : undefined,
              keyFindings: ['Set LLM_API_KEY (and optional LLM_BASE_URL, LLM_MODEL) as Cloudflare Worker secrets and re-run this workflow to generate a real evidence-grounded engineering audit.'],
              recommendations: ['Do not treat mock-mode executions as completed AI analysis.'],
            };
            exec.reportJson = JSON.stringify(report);
            stepOut = { mockMode: true, validated: false, provider: 'mock-edge', report };
          } else {
            const resp = await callOpenAiCompatible({
              config: llmCfg,
              systemPrompt: 'You are a principal software architect. Return valid JSON ONLY with keys: title, executiveSummary, repository, metrics, techStack, keyFindings, recommendations, generatedAt. Every finding MUST reference actual filenames, classes, methods, or data present in the provided step outputs. Never invent findings.',
              messages: [
                {
                  role: 'user',
                  content: `${resolvedPrompt}\n\nRETRIEVED EVIDENCE:\n${contextSummary}`,
                },
              ],
              maxTokens: 1600,
            });
            stepTokens = resp.totalTokens;
            exec.llmProvider = resp.provider;
            exec.llmModel = resp.model;
            const report = validateAndParseReport(resp.content, { ...repoMeta, repoUrl: input.repo_url || input.repoUrl }, resp.provider, resp.model);
            exec.reportJson = JSON.stringify(report);
            stepOut = { mockMode: false, validated: true, provider: resp.provider, model: resp.model, report };
          }
        }
        lastError = null;
        break;
      } catch (err) {
        lastError = err;
      }
    }

    es.inputJson = JSON.stringify(resolvedInputRecord);
    es.durationMs = Date.now() - st0;
    es.tokensUsed = stepTokens;
    es.finishedAt = nowIso();
    exec.totalTokens += stepTokens;

    if (lastError) {
      const msg = String(lastError.message || lastError);
      es.status = 'FAILED';
      es.errorMessage = msg;
      for (let k = i + 1; k < execSteps.length; k++) {
        if (execSteps[k].status === 'PENDING') execSteps[k].status = 'SKIPPED';
      }
      exec.status = 'FAILED';
      exec.errorMessage = `Step '${def.name}' failed: ${msg}`;
      exec.finishedAt = nowIso();
      exec.totalDurationMs = Date.now() - new Date(exec.startedAt).getTime();
      state.auditLogs.unshift({ id: uid(), actor: 'engine', action: 'EXECUTION_FAILED', resourceType: 'WORKFLOW_EXECUTION', resourceId: exec.id, detailsJson: JSON.stringify({ error: msg }), createdAt: nowIso() });
      return;
    }

    es.status = 'COMPLETED';
    es.outputJson = JSON.stringify(stepOut);
    stepOutputs[def.id] = stepOut;
    lastOutput = stepOut;

    if (def.type === 'CONDITION') {
      const targetId = stepOut.matched ? def.nextStepOnTrue : def.nextStepOnFalse;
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

  exec.mockExecution = usedMockAi;
  exec.status = usedMockAi ? 'COMPLETED_MOCK' : 'COMPLETED';
  exec.outputJson = JSON.stringify(lastOutput);
  exec.finishedAt = nowIso();
  exec.totalDurationMs = Date.now() - new Date(exec.startedAt).getTime();
  state.auditLogs.unshift({
    id: uid(),
    actor: 'engine',
    action: usedMockAi ? 'EXECUTION_COMPLETED_MOCK' : 'EXECUTION_COMPLETED',
    resourceType: 'WORKFLOW_EXECUTION',
    resourceId: exec.id,
    detailsJson: JSON.stringify({ durationMs: exec.totalDurationMs, totalTokens: exec.totalTokens, provider: exec.llmProvider }),
    createdAt: nowIso(),
  });
}

export default {
  async fetch(request, env = {}) {
    const url = new URL(request.url);

    // Optional transparent proxy to the real Java 21 Spring Boot + PostgreSQL backend
    if (url.pathname.startsWith('/api/') && env.BACKEND_ORIGIN) {
      const target = `${String(env.BACKEND_ORIGIN).replace(/\/+$/, '')}${url.pathname}${url.search}`;
      return fetch(new Request(target, request));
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
      return json({ message: String(e.message || e) }, 400);
    }
    const llmCfg = resolveLlmConfig(effectiveEnv);

    try {
      // Auth
      if (path === '/auth/login' && method === 'POST') {
        const body = await request.json();
        const user = { id: 'edge-admin', email: body.email || 'admin@agentforge.local', displayName: 'Admin Engineer', role: 'ADMIN' };
        state.auditLogs.unshift({ id: uid(), actor: user.email, action: 'LOGIN', resourceType: 'USER', resourceId: user.id, detailsJson: '{}', createdAt: nowIso() });
        return json({ token: 'edge-session-token', user });
      }
      if (path === '/auth/register' && method === 'POST') {
        const body = await request.json();
        const user = { id: uid(), email: body.email, displayName: body.displayName || 'Operator', role: 'OPERATOR' };
        return json({ token: 'edge-session-token', user });
      }
      if (path === '/auth/me') {
        return json({ id: 'edge-admin', email: 'admin@agentforge.local', displayName: 'Admin Engineer', role: 'ADMIN' });
      }

      // Overview
      if (path === '/overview') {
        const completed = state.executions.filter((e) => e.status === 'COMPLETED' || e.status === 'COMPLETED_MOCK').length;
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
          activeLlmProvider: llmCfg.providerName,
          activeLlmModel: llmCfg.model,
          mockMode: llmCfg.isMock,
          llmError: llmCfg.error || null,
          demoWorkflowId: state.workflows.find((w) => w.demo)?.id || state.workflows[0]?.id || null,
          recentExecutions: state.executions.slice(0, 8),
        });
      }

      // Workflows
      if (path === '/workflows' && method === 'GET') return json(state.workflows);
      if (path === '/workflows' && method === 'POST') {
        const body = await request.json();
        const wf = { ...body, id: body.id || uid(), version: 1, demo: false, createdBy: 'admin@agentforge.local', createdAt: nowIso(), updatedAt: nowIso() };
        state.workflows = state.workflows.filter((w) => w.id !== wf.id);
        state.workflows.unshift(wf);
        state.auditLogs.unshift({ id: uid(), actor: 'admin@agentforge.local', action: 'WORKFLOW_CREATED', resourceType: 'WORKFLOW', resourceId: wf.id, detailsJson: JSON.stringify({ name: wf.name }), createdAt: nowIso() });
        return json(wf);
      }
      const wfMatch = path.match(/^\/workflows\/([^/]+)(\/duplicate|\/run)?$/);
      if (wfMatch) {
        const [, id, sub] = wfMatch;
        let wf = state.workflows.find((w) => w.id === id);
        if (!sub && method === 'GET') {
          return wf ? json(wf) : json({ message: 'Workflow not found' }, 404);
        }
        if (!sub && method === 'PUT') {
          const body = await request.json();
          if (wf) {
            Object.assign(wf, body, { id, version: wf.version + 1, updatedAt: nowIso() });
          } else {
            // Upsert cleanly if this isolate restarted
            wf = { ...body, id, version: (body.version || 0) + 1, demo: Boolean(body.demo), createdBy: body.createdBy || 'admin@agentforge.local', createdAt: body.createdAt || nowIso(), updatedAt: nowIso() };
            state.workflows.unshift(wf);
          }
          state.auditLogs.unshift({ id: uid(), actor: 'admin@agentforge.local', action: 'WORKFLOW_UPDATED', resourceType: 'WORKFLOW', resourceId: wf.id, detailsJson: JSON.stringify({ name: wf.name }), createdAt: nowIso() });
          return json(wf);
        }
        if (!sub && method === 'DELETE') {
          state.workflows = state.workflows.filter((w) => w.id !== id);
          return json({ deleted: true, id });
        }
        if (sub === '/duplicate' && method === 'POST') {
          const body = await request.json().catch(() => ({}));
          const source = wf || body.workflow;
          if (!source) return json({ message: 'Workflow not found' }, 404);
          const copy = { ...JSON.parse(JSON.stringify(source)), id: uid(), name: `${source.name} (Copy)`, demo: false, status: 'DRAFT', version: 1, createdAt: nowIso(), updatedAt: nowIso() };
          state.workflows.unshift(copy);
          return json(copy);
        }
        if (sub === '/run' && method === 'POST') {
          const body = await request.json().catch(() => ({}));
          // Fallback to client-supplied workflow definition if another isolate handled create/update
          let runTarget = wf;
          if (!runTarget && body.workflow && Array.isArray(body.workflow.steps)) {
            runTarget = { ...body.workflow, id };
            if (!body.singleStepId) {
              state.workflows.unshift(runTarget);
            }
          }
          if (!runTarget) return json({ message: 'Workflow not found. Please save the workflow and try again.' }, 404);
          if (!Array.isArray(runTarget.steps) || runTarget.steps.length === 0) {
            return json({ message: 'Workflow has no steps configured.' }, 400);
          }
          // Single-step execution mode (runs only the chosen step, never mutates saved workflow)
          if (body.singleStepId) {
            const match = runTarget.steps.find((s) => s.id === body.singleStepId);
            if (!match) return json({ message: `Step '${body.singleStepId}' not found.` }, 404);
            runTarget = { ...runTarget, name: `${runTarget.name} — Step: ${match.name}`, steps: [match] };
          }
          if (Array.isArray(body.agents)) {
            for (const ag of body.agents) {
              if (ag?.id && !state.agents.some((existing) => existing.id === ag.id)) {
                state.agents.push(ag);
              }
            }
          }
          const input = body.input && Object.keys(body.input).length ? body.input : (runTarget.defaultInput || {});
          const exec = await runWorkflow(state, runTarget, input, 'admin@agentforge.local', effectiveEnv);
          const _detail = {
            execution: exec,
            input: JSON.parse(exec.inputJson || 'null'),
            output: JSON.parse(exec.outputJson || 'null'),
            report: exec.reportJson ? JSON.parse(exec.reportJson) : null,
            steps: state.steps[exec.id] || [],
            toolCalls: state.toolCalls[exec.id] || [],
            approvals: state.approvals.filter((a) => a.executionId === exec.id),
          };
          return json({ ...exec, _detail });
        }
      }

      // Agents
      if (path === '/agents' && method === 'GET') return json(state.agents);
      if (path === '/agents' && method === 'POST') {
        const body = await request.json();
        const ag = { ...body, id: body.id || uid(), createdBy: 'admin@agentforge.local', createdAt: nowIso(), updatedAt: nowIso() };
        state.agents = state.agents.filter((a) => a.id !== ag.id);
        state.agents.unshift(ag);
        return json(ag);
      }
      const agMatch = path.match(/^\/agents\/([^/]+)$/);
      if (agMatch) {
        const id = agMatch[1];
        let ag = state.agents.find((a) => a.id === id);
        if (method === 'PUT') {
          const body = await request.json();
          if (ag) {
            Object.assign(ag, body, { id, updatedAt: nowIso() });
          } else {
            ag = { ...body, id, createdBy: body.createdBy || 'admin@agentforge.local', createdAt: body.createdAt || nowIso(), updatedAt: nowIso() };
            state.agents.unshift(ag);
          }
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
          return json(await execTool(name, args, effectiveEnv));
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
        if (!exec && sub !== '/rerun') return json({ message: 'Execution not found' }, 404);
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
          const body = await request.json().catch(() => ({}));
          const wf = state.workflows.find((w) => w.id === (exec?.workflowId || body.workflow?.id)) || body.workflow;
          if (!wf || !Array.isArray(wf.steps)) return json({ message: 'Original workflow missing' }, 404);
          if (Array.isArray(body.agents)) {
            for (const ag of body.agents) {
              if (ag?.id && !state.agents.some((existing) => existing.id === ag.id)) state.agents.push(ag);
            }
          }
          const input = body.input && Object.keys(body.input).length
            ? body.input
            : (exec ? JSON.parse(exec.inputJson || '{}') : (wf.defaultInput || {}));
          const fresh = await runWorkflow(state, wf, input, 'admin@agentforge.local', effectiveEnv);
          const _detail = {
            execution: fresh,
            input: JSON.parse(fresh.inputJson || 'null'),
            output: JSON.parse(fresh.outputJson || 'null'),
            report: fresh.reportJson ? JSON.parse(fresh.reportJson) : null,
            steps: state.steps[fresh.id] || [],
            toolCalls: state.toolCalls[fresh.id] || [],
            approvals: state.approvals.filter((a) => a.executionId === fresh.id),
          };
          return json({ ...fresh, _detail });
        }
      }

      // Approvals
      if (path === '/approvals' && method === 'GET') return json(state.approvals);
      const apMatch = path.match(/^\/approvals\/([^/]+)\/decide$/);
      if (apMatch && method === 'POST') {
        const body = await request.json().catch(() => ({}));
        let a = state.approvals.find((x) => x.id === apMatch[1]);
        let exec = a ? state.executions.find((e) => e.id === a.executionId) : null;

        // Rehydrate paused execution cleanly if another isolate created it
        if (!a && body.detail?.execution && body.detail?.approvals) {
          const d = body.detail;
          exec = d.execution;
          state.executions.unshift(exec);
          state.steps[exec.id] = d.steps || [];
          state.toolCalls[exec.id] = d.toolCalls || [];
          for (const ap of d.approvals) {
            if (!state.approvals.some((x) => x.id === ap.id)) state.approvals.unshift(ap);
          }
          a = state.approvals.find((x) => x.id === apMatch[1]);
        }
        if (!a) return json({ message: 'Approval not found' }, 404);

        let wf = exec ? state.workflows.find((w) => w.id === exec.workflowId) : null;
        if (!wf && body.workflow) {
          wf = body.workflow;
          state.workflows.unshift(wf);
        }
        if (Array.isArray(body.agents)) {
          for (const ag of body.agents) {
            if (ag?.id && !state.agents.some((existing) => existing.id === ag.id)) state.agents.push(ag);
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
        const _detail = exec ? {
          execution: exec,
          input: JSON.parse(exec.inputJson || 'null'),
          output: JSON.parse(exec.outputJson || 'null'),
          report: exec.reportJson ? JSON.parse(exec.reportJson) : null,
          steps: state.steps[exec.id] || [],
          toolCalls: state.toolCalls[exec.id] || [],
          approvals: state.approvals.filter((x) => x.executionId === exec.id),
        } : undefined;
        return json({ approval: a, execution: exec, _detail });
      }

      // Live LLM connection test (accepts BYOK headers or server secrets, never returns key)
      if (path === '/settings/test-llm' && method === 'POST') {
        if (llmCfg.mode === 'error') {
          return json({ ok: false, error: llmCfg.error }, 400);
        }
        if (llmCfg.isMock) {
          return json({ ok: false, error: 'No real LLM API key provided. Enter your API key above or select a preset.' }, 400);
        }
        const t0 = Date.now();
        try {
          const resp = await callOpenAiCompatible({
            config: { ...llmCfg, timeoutSeconds: Math.min(llmCfg.timeoutSeconds, 20) },
            systemPrompt: 'Respond with exactly: OK',
            messages: [{ role: 'user', content: 'Connection check' }],
            maxTokens: 16,
          });
          return json({
            ok: true,
            provider: resp.provider,
            model: resp.model,
            latencyMs: Date.now() - t0,
            reply: resp.content.slice(0, 80),
          });
        } catch (err) {
          return json({ ok: false, error: String(err.message || err), latencyMs: Date.now() - t0 }, 400);
        }
      }

      // Settings (never exposes secret values)
      if (path === '/settings') {
        return json({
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
            githubTokenConfigured: Boolean(effectiveEnv.GITHUB_TOKEN && String(effectiveEnv.GITHUB_TOKEN).trim()),
            githubMockFallbackEnabled: false,
          },
          executionDefaults: { defaultMaxSteps: 8, defaultMaxDurationSeconds: 90, defaultTokenBudget: 16000 },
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
