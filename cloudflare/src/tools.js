// Extensible, permission-tagged Tool Registry (16 safe tools — zero shell or arbitrary code execution).
import {
  getGitHubCommits,
  getGitHubFile,
  getGitHubPullRequests,
  getGitHubReadme,
  getGitHubRepoMetadata,
  getGitHubTree,
  runGitHubDiagnostic,
} from './github.js';
import { redactSecrets, SAFE_DOMAINS, validateSafeHttpUrl } from './security.js';

const MAX_HTTP_RESPONSE_CHARS = 12_000;

export const TOOLS = [
  {
    name: 'github_repo',
    description: 'Retrieves repository metadata, default branch, stars, forks, license, and languages via the official GitHub REST API.',
    category: 'github',
    sensitive: false,
    permission: 'github:read',
    timeoutMs: 15000,
    safetyNote: 'Read-only api.github.com request with 10-min edge cache. Never fabricates stars/forks.',
    inputSchema: [
      { name: 'repoUrl', type: 'string', description: 'GitHub URL, .git URL, tree/blob URL, or owner/repo', required: true },
      { name: 'includeReadme', type: 'boolean', description: 'Include README excerpt', required: false, defaultValue: false },
      { name: 'includeLanguages', type: 'boolean', description: 'Include language breakdown', required: false, defaultValue: true },
    ],
  },
  {
    name: 'github_tree',
    description: 'Discovers the default branch and lists actual repository file paths via the GitHub Git Trees API.',
    category: 'github',
    sensitive: false,
    permission: 'github:read',
    timeoutMs: 15000,
    safetyNote: 'Read-only api.github.com request. Supports optional subdir filter and entry cap.',
    inputSchema: [
      { name: 'repoUrl', type: 'string', description: 'GitHub URL or owner/repo', required: true },
      { name: 'branch', type: 'string', description: 'Branch name (defaults to discovered default_branch)', required: false },
      { name: 'subdir', type: 'string', description: 'Optional subdirectory filter', required: false },
      { name: 'maxEntries', type: 'number', description: 'Max file entries (1-200)', required: false, defaultValue: 100 },
      { name: 'includeBlobsOnly', type: 'boolean', description: 'Only return files (blobs)', required: false, defaultValue: true },
    ],
  },
  {
    name: 'github_file',
    description: 'Reads actual UTF-8 source/doc file content via raw.githubusercontent.com CDN (public repos) or GitHub Contents API.',
    category: 'github',
    sensitive: false,
    permission: 'github:read',
    timeoutMs: 15000,
    safetyNote: 'Rejects path traversal. Uses raw CDN to bypass 60/hr REST limit and handles >1 MB files via download_url.',
    inputSchema: [
      { name: 'repoUrl', type: 'string', description: 'GitHub URL or owner/repo', required: true },
      { name: 'path', type: 'string', description: 'Exact file path returned by github_tree (e.g. Interpreter.java)', required: true },
      { name: 'ref', type: 'string', description: 'Optional branch, tag, or commit SHA', required: false },
      { name: 'maxBytes', type: 'number', description: 'Max chars returned (default 20000, max 100000)', required: false, defaultValue: 20000 },
    ],
  },
  {
    name: 'github_readme',
    description: 'Retrieves repository README automatically across common filenames/casings (README.md, ReadMe.txt, README.txt).',
    category: 'github',
    sensitive: false,
    permission: 'github:read',
    timeoutMs: 15000,
    safetyNote: 'Read-only. Avoids 404 errors caused by guessing README filename casing.',
    inputSchema: [
      { name: 'repoUrl', type: 'string', description: 'GitHub URL or owner/repo', required: true },
      { name: 'ref', type: 'string', description: 'Optional branch or commit SHA', required: false },
      { name: 'maxBytes', type: 'number', description: 'Max chars returned', required: false, defaultValue: 12000 },
    ],
  },
  {
    name: 'github_commits',
    description: 'Retrieves recent commit history (SHA, subject, author, date) via the official GitHub Commits API.',
    category: 'github',
    sensitive: false,
    permission: 'github:read',
    timeoutMs: 15000,
    safetyNote: 'Read-only api.github.com request.',
    inputSchema: [
      { name: 'repoUrl', type: 'string', description: 'GitHub URL or owner/repo', required: true },
      { name: 'perPage', type: 'number', description: 'Commits to return (1-30)', required: false, defaultValue: 10 },
      { name: 'ref', type: 'string', description: 'Optional branch or SHA', required: false },
    ],
  },
  {
    name: 'github_pull_requests',
    description: 'Lists open, closed, or all pull requests for a repository via the official GitHub API.',
    category: 'github',
    sensitive: false,
    permission: 'github:read',
    timeoutMs: 15000,
    safetyNote: 'Read-only api.github.com request.',
    inputSchema: [
      { name: 'repoUrl', type: 'string', description: 'GitHub URL or owner/repo', required: true },
      { name: 'state', type: 'string', description: 'open | closed | all', required: false, defaultValue: 'open' },
      { name: 'perPage', type: 'number', description: 'PRs to return (1-20)', required: false, defaultValue: 10 },
    ],
  },
  {
    name: 'github_diagnostic',
    description: 'Runs structured connectivity & retrieval diagnostics against a GitHub repository (metadata, default branch, tree, README, sample file).',
    category: 'github',
    sensitive: false,
    permission: 'github:read',
    timeoutMs: 25000,
    safetyNote: 'Returns detailed pass/fail per check without exposing any token.',
    inputSchema: [
      { name: 'repoUrl', type: 'string', description: 'GitHub URL or owner/repo', required: true },
      { name: 'sampleFile', type: 'string', description: 'Optional file path to verify', required: false },
    ],
  },
  {
    name: 'calculator',
    description: 'Evaluates arithmetic expressions safely using a recursive-descent parser (no eval or code execution).',
    category: 'developer',
    sensitive: false,
    permission: 'compute:safe',
    timeoutMs: 2000,
    safetyNote: 'Pure in-memory math parser. Supports +, -, *, /, %, ^, parentheses.',
    inputSchema: [
      { name: 'expression', type: 'string', description: "Arithmetic expression, e.g. '(120 + 80) * 3 / 4'", required: true },
      { name: 'precision', type: 'number', description: 'Decimal precision (0-10)', required: false, defaultValue: 4 },
    ],
  },
  {
    name: 'datetime',
    description: 'Date and time utilities: current ISO timestamp, offset add, and duration diff.',
    category: 'developer',
    sensitive: false,
    permission: 'compute:safe',
    timeoutMs: 2000,
    safetyNote: 'Pure Date computation. No external calls.',
    inputSchema: [
      { name: 'operation', type: 'string', description: 'now | diff | add | format', required: true, defaultValue: 'now' },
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
    category: 'developer',
    sensitive: false,
    permission: 'network:allowlist',
    timeoutMs: 12000,
    safetyNote: 'Blocks localhost, private IPs, metadata hosts, credentials, redirects, and domains outside allowlist.',
    inputSchema: [
      { name: 'url', type: 'string', description: 'HTTPS/HTTP URL on an allowlisted domain', required: true },
      { name: 'timeoutSeconds', type: 'number', description: 'Timeout (1-20s)', required: false, defaultValue: 10 },
    ],
  },
  {
    name: 'url_validate',
    description: 'Validates a URL against SSRF, protocol, credential, and allowlist rules without making network requests.',
    category: 'developer',
    sensitive: false,
    permission: 'compute:safe',
    timeoutMs: 1000,
    safetyNote: 'Zero network calls.',
    inputSchema: [
      { name: 'url', type: 'string', description: 'URL to validate', required: true },
      { name: 'enforceAllowlist', type: 'boolean', description: 'Check domain allowlist', required: false, defaultValue: true },
    ],
  },
  {
    name: 'text_json',
    description: 'Processes text and JSON safely: stats, validate_json, keys, extract, truncate.',
    category: 'data',
    sensitive: false,
    permission: 'compute:safe',
    timeoutMs: 3000,
    safetyNote: 'In-memory text/JSON transformation. No scripts.',
    inputSchema: [
      { name: 'operation', type: 'string', description: 'stats | validate_json | keys | extract | truncate', required: true, defaultValue: 'stats' },
      { name: 'input', type: 'string', description: 'Text or JSON payload', required: true },
      { name: 'path', type: 'string', description: 'Dot-delimited JSON path', required: false },
      { name: 'maxLength', type: 'number', description: 'Max length for truncate', required: false, defaultValue: 500 },
    ],
  },
  {
    name: 'text_diff',
    description: 'Compares two text inputs line-by-line and reports added/removed/unchanged counts and unified changes.',
    category: 'developer',
    sensitive: false,
    permission: 'compute:safe',
    timeoutMs: 3000,
    safetyNote: 'Pure in-memory line diff.',
    inputSchema: [
      { name: 'before', type: 'string', description: 'Original text', required: true },
      { name: 'after', type: 'string', description: 'Updated text', required: true },
    ],
  },
  {
    name: 'csv_inspect',
    description: 'Parses and profiles CSV data: headers, row count, null counts, sample rows, and inferred column types.',
    category: 'data',
    sensitive: false,
    permission: 'compute:safe',
    timeoutMs: 3000,
    safetyNote: 'Pure in-memory CSV profiling. Caps preview rows cleanly.',
    inputSchema: [
      { name: 'csv', type: 'string', description: 'Raw CSV text (header + rows)', required: true },
      { name: 'sampleRows', type: 'number', description: 'Sample rows to return (1-20)', required: false, defaultValue: 5 },
    ],
  },
  {
    name: 'json_transform',
    description: 'Transforms JSON arrays/objects safely: pick keys, filter by equality, or project summary counts.',
    category: 'data',
    sensitive: false,
    permission: 'compute:safe',
    timeoutMs: 3000,
    safetyNote: 'No eval or arbitrary scripts.',
    inputSchema: [
      { name: 'input', type: 'string', description: 'JSON object or array string', required: true },
      { name: 'pickKeys', type: 'string', description: 'Comma-separated keys to retain', required: false },
      { name: 'filterKey', type: 'string', description: 'Optional array item key to filter on', required: false },
      { name: 'filterValue', type: 'string', description: 'Expected string value for filterKey', required: false },
    ],
  },
  {
    name: 'workflow_log',
    description: 'Emits a structured redacted log message recorded into execution history.',
    category: 'observability',
    sensitive: false,
    permission: 'log:write',
    timeoutMs: 1000,
    safetyNote: 'Secrets automatically redacted before logging.',
    inputSchema: [
      { name: 'message', type: 'string', description: 'Structured log message', required: true },
      { name: 'level', type: 'string', description: 'INFO | WARN | ERROR', required: false, defaultValue: 'INFO' },
      { name: 'tag', type: 'string', description: 'Optional category tag', required: false, defaultValue: 'workflow' },
    ],
  },
  {
    name: 'web_research',
    description: 'Searches public knowledge sources (Wikipedia and Hacker News) with zero API keys required for real-time topic, tech, news, or concept research.',
    category: 'research',
    sensitive: false,
    permission: 'web:read',
    timeoutMs: 12000,
    safetyNote: 'Queries only official public Wikipedia & HN Algolia REST APIs with timeouts and size limits. Results are untrusted external data.',
    inputSchema: [
      { name: 'query', type: 'string', description: 'Search topic, question, library, person, or event', required: true },
      { name: 'source', type: 'string', description: 'both | wikipedia | hackernews', required: false, defaultValue: 'both' },
      { name: 'limit', type: 'number', description: 'Max results per source (1-8)', required: false, defaultValue: 4 },
    ],
  },
  {
    name: 'regex_extract',
    description: 'Extracts emails, URLs, numbers, ISO dates, IPv4 addresses, or custom bounded regex matches from arbitrary text.',
    category: 'data',
    sensitive: false,
    permission: 'data:read',
    timeoutMs: 2000,
    safetyNote: 'Guards against catastrophic backtracking (ReDoS) by capping text and pattern length and disallowing nested quantifiers.',
    inputSchema: [
      { name: 'text', type: 'string', description: 'Source text to scan', required: true },
      { name: 'preset', type: 'string', description: 'emails | urls | numbers | dates | ipv4 | custom', required: false, defaultValue: 'urls' },
      { name: 'pattern', type: 'string', description: 'Custom regex pattern (when preset=custom, max 120 chars)', required: false },
    ],
  },
  {
    name: 'unit_convert',
    description: 'Converts numeric quantities across data sizes (B/KB/MB/GB/TB), time (ms/s/m/h/d), temperature (C/F/K), distance (m/km/mi/ft), and mass (g/kg/lb/oz).',
    category: 'developer',
    sensitive: false,
    permission: 'compute:safe',
    timeoutMs: 1000,
    safetyNote: 'Pure deterministic unit conversion table. Zero code execution.',
    inputSchema: [
      { name: 'value', type: 'number', description: 'Numeric value to convert', required: true },
      { name: 'from', type: 'string', description: 'Source unit (e.g. GB, ms, C, km, kg)', required: true },
      { name: 'to', type: 'string', description: 'Target unit (e.g. MB, h, F, mi, lb)', required: true },
    ],
  },
  {
    name: 'markdown_table',
    description: 'Converts a JSON array of objects or CSV text into a cleanly formatted GitHub-Flavored Markdown table.',
    category: 'data',
    sensitive: false,
    permission: 'data:read',
    timeoutMs: 1500,
    safetyNote: 'Escapes pipe characters safely. Pure deterministic formatting.',
    inputSchema: [
      { name: 'data', type: 'string', description: 'JSON array string or CSV text', required: true },
      { name: 'format', type: 'string', description: 'auto | json | csv', required: false, defaultValue: 'auto' },
      { name: 'maxRows', type: 'number', description: 'Maximum rows to render (1-50)', required: false, defaultValue: 25 },
    ],
  },
];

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

function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (inQuotes && line[i + 1] === '"') { cur += '"'; i++; }
      else inQuotes = !inQuotes;
    } else if (c === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += c;
    }
  }
  out.push(cur.trim());
  return out;
}

function truncate(str, max) {
  const s = String(str ?? '');
  return s.length > max ? `${s.slice(0, max)}\n...[truncated ${s.length - max} chars]` : s;
}

export async function execTool(name, args = {}, env = {}) {
  const t0 = Date.now();
  try {
    let output = {};
    switch (name) {
      case 'github_repo':
        output = await getGitHubRepoMetadata(args, env);
        break;
      case 'github_tree':
        output = await getGitHubTree(args, env);
        break;
      case 'github_file':
        output = await getGitHubFile(args, env);
        break;
      case 'github_readme':
        output = await getGitHubReadme(args, env);
        break;
      case 'github_commits':
        output = await getGitHubCommits(args, env);
        break;
      case 'github_pull_requests':
        output = await getGitHubPullRequests(args, env);
        break;
      case 'github_diagnostic':
        output = await runGitHubDiagnostic(args, env);
        break;
      case 'calculator': {
        if (!args.expression) throw new Error("Missing required argument 'expression'");
        const precision = Math.max(0, Math.min(10, Number(args.precision ?? 4)));
        const val = Number(evalMath(args.expression).toFixed(precision));
        output = { expression: String(args.expression), result: val, formatted: String(val) };
        break;
      }
      case 'datetime': {
        const op = String(args.operation || 'now').toLowerCase();
        const now = new Date();
        if (op === 'now') {
          output = { operation: 'now', timezone: args.timezone || 'UTC', iso: now.toISOString(), date: now.toISOString().slice(0, 10), epochSeconds: Math.floor(now.getTime() / 1000) };
        } else if (op === 'diff') {
          const a = new Date(args.timestamp || now.toISOString());
          const b = new Date(args.otherTimestamp || now.toISOString());
          const secs = Math.floor((b - a) / 1000);
          output = { operation: 'diff', from: a.toISOString(), to: b.toISOString(), seconds: secs, hours: Math.floor(secs / 3600), days: Math.floor(secs / 86400) };
        } else if (op === 'add') {
          const base = new Date(args.timestamp || now.toISOString());
          const amount = Number(args.amount || 0);
          const mult = args.unit === 'minutes' ? 60_000 : args.unit === 'hours' ? 3_600_000 : 86_400_000;
          output = { operation: 'add', input: base.toISOString(), resultIso: new Date(base.getTime() + amount * mult).toISOString() };
        } else {
          output = { operation: op, iso: now.toISOString() };
        }
        break;
      }
      case 'url_validate': {
        const enforceAllowlist = args.enforceAllowlist !== false;
        try {
          const u = validateSafeHttpUrl(args.url, { enforceAllowlist });
          output = { valid: true, url: u.toString(), host: u.hostname, protocol: u.protocol, allowedDomains: SAFE_DOMAINS };
        } catch (err) {
          output = { valid: false, reason: err.message, allowedDomains: SAFE_DOMAINS };
        }
        break;
      }
      case 'http_get': {
        const u = validateSafeHttpUrl(args.url, { enforceAllowlist: true });
        const timeoutMs = Math.max(1, Math.min(20, Number(args.timeoutSeconds || 10))) * 1000;
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
          const r = await fetch(u.toString(), { headers: { 'User-Agent': 'AgentForge/2.0' }, redirect: 'manual', signal: ctrl.signal });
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
        break;
      }
      case 'text_json': {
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
        break;
      }
      case 'text_diff': {
        const beforeLines = String(args.before ?? '').split(/\r?\n/);
        const afterLines = String(args.after ?? '').split(/\r?\n/);
        const beforeSet = new Set(beforeLines);
        const afterSet = new Set(afterLines);
        const removed = beforeLines.filter((l) => !afterSet.has(l));
        const added = afterLines.filter((l) => !beforeSet.has(l));
        output = {
          beforeLines: beforeLines.length,
          afterLines: afterLines.length,
          addedCount: added.length,
          removedCount: removed.length,
          added: added.slice(0, 50),
          removed: removed.slice(0, 50),
          identical: added.length === 0 && removed.length === 0 && beforeLines.join('\n') === afterLines.join('\n'),
        };
        break;
      }
      case 'csv_inspect': {
        const raw = String(args.csv || '').trim();
        if (!raw) throw new Error("Missing required argument 'csv'");
        const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
        const headers = parseCsvLine(lines[0]);
        const rows = lines.slice(1).map(parseCsvLine);
        const profile = headers.map((h, ci) => {
          const vals = rows.map((r) => r[ci] ?? '');
          const nonEmpty = vals.filter((v) => v !== '');
          const allNumeric = nonEmpty.length > 0 && nonEmpty.every((v) => !Number.isNaN(Number(v)));
          return {
            column: h,
            inferredType: allNumeric ? 'number' : 'string',
            nonEmptyCount: nonEmpty.length,
            nullCount: vals.length - nonEmpty.length,
          };
        });
        const sampleCount = Math.max(1, Math.min(20, Number(args.sampleRows || 5)));
        output = {
          columnCount: headers.length,
          rowCount: rows.length,
          headers,
          profile,
          sampleRows: rows.slice(0, sampleCount).map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i] ?? '']))),
        };
        break;
      }
      case 'json_transform': {
        const parsed = JSON.parse(String(args.input || 'null'));
        const pick = args.pickKeys ? String(args.pickKeys).split(',').map((k) => k.trim()).filter(Boolean) : [];
        const filterKey = args.filterKey ? String(args.filterKey).trim() : '';
        const filterVal = args.filterValue !== undefined ? String(args.filterValue) : '';
        const projectObj = (item) => {
          if (!pick.length || !item || typeof item !== 'object') return item;
          return Object.fromEntries(pick.filter((k) => k in item).map((k) => [k, item[k]]));
        };
        if (Array.isArray(parsed)) {
          const filtered = filterKey ? parsed.filter((it) => String(it?.[filterKey] ?? '') === filterVal) : parsed;
          const result = filtered.map(projectObj);
          output = { type: 'array', inputCount: parsed.length, outputCount: result.length, result };
        } else {
          output = { type: typeof parsed, result: projectObj(parsed) };
        }
        break;
      }
      case 'workflow_log': {
        if (!args.message) throw new Error("Missing required argument 'message'");
        output = {
          logged: true,
          level: String(args.level || 'INFO').toUpperCase(),
          tag: args.tag || 'workflow',
          message: redactSecrets(truncate(args.message, 1000)),
          timestamp: new Date().toISOString(),
        };
        break;
      }
      case 'web_research': {
        const query = String(args.query || '').trim();
        if (!query) throw new Error("Missing required argument 'query'");
        const source = String(args.source || 'both').toLowerCase();
        const limit = Math.max(1, Math.min(8, Number(args.limit || 4)));
        const results = { query, wikipedia: [], hackernews: [] };
        const fetchJsonTimed = async (targetUrl) => {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 9000);
          try {
            const r = await fetch(targetUrl, {
              headers: { 'User-Agent': 'AgentForge/2.2 (https://agentforge.2300030935.workers.dev)' },
              signal: ctrl.signal,
            });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            return await r.json();
          } finally {
            clearTimeout(timer);
          }
        };
        const tasks = [];
        if (source === 'both' || source === 'wikipedia') {
          tasks.push((async () => {
            try {
              const data = await fetchJsonTimed(
                `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=${limit}&format=json&utf8=1`
              );
              results.wikipedia = (data?.query?.search || []).map((item) => ({
                title: item.title,
                snippet: String(item.snippet || '').replace(/<[^>]+>/g, ''),
                url: `https://en.wikipedia.org/wiki/${encodeURIComponent(String(item.title || '').replace(/ /g, '_'))}`,
              }));
            } catch (err) {
              results.wikipediaError = String(err.message || err);
            }
          })());
        }
        if (source === 'both' || source === 'hackernews') {
          tasks.push((async () => {
            try {
              const data = await fetchJsonTimed(
                `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(query)}&hitsPerPage=${limit}`
              );
              results.hackernews = (data?.hits || []).map((hit) => ({
                title: hit.title || hit.story_title || '',
                url: hit.url || `https://news.ycombinator.com/item?id=${hit.objectID}`,
                points: hit.points || 0,
                author: hit.author || '',
                createdAt: hit.created_at || '',
              }));
            } catch (err) {
              results.hackernewsError = String(err.message || err);
            }
          })());
        }
        await Promise.all(tasks);
        output = results;
        break;
      }
      case 'regex_extract': {
        const text = String(args.text ?? '');
        if (!text) throw new Error("Missing required argument 'text'");
        if (text.length > 50_000) throw new Error('Text exceeds 50,000 char safety limit.');
        const preset = String(args.preset || 'urls').toLowerCase();
        const PRESETS = {
          emails: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
          urls: /https?:\/\/[^\s"'<>)\]]+/g,
          numbers: /-?\d+(?:\.\d+)?/g,
          dates: /\b\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2})?Z?)?\b/g,
          ipv4: /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g,
        };
        let re;
        if (preset === 'custom') {
          const pat = String(args.pattern || '');
          if (!pat || pat.length > 120) throw new Error('Custom pattern must be 1-120 characters.');
          if (/(\([^)]*[+*][^)]*\))[+*]/.test(pat)) {
            throw new Error('Rejected unsafe nested quantifier pattern (ReDoS guard).');
          }
          re = new RegExp(pat, 'gi');
        } else if (PRESETS[preset]) {
          re = new RegExp(PRESETS[preset].source, 'gi');
        } else {
          throw new Error(`Unknown preset '${preset}'. Use emails, urls, numbers, dates, ipv4, or custom.`);
        }
        const rawMatches = text.match(re) || [];
        const unique = Array.from(new Set(rawMatches));
        output = { preset, totalMatches: rawMatches.length, uniqueCount: unique.length, matches: unique.slice(0, 100) };
        break;
      }
      case 'unit_convert': {
        const val = Number(args.value);
        if (!Number.isFinite(val)) throw new Error("Argument 'value' must be a finite number.");
        const from = String(args.from || '').trim().toLowerCase();
        const to = String(args.to || '').trim().toLowerCase();
        const LINEAR = {
          data: { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4 },
          time: { ms: 0.001, s: 1, m: 60, h: 3600, d: 86400 },
          distance: { mm: 0.001, cm: 0.01, m: 1, km: 1000, in: 0.0254, ft: 0.3048, mi: 1609.344 },
          mass: { mg: 0.001, g: 1, kg: 1000, oz: 28.349523125, lb: 453.59237 },
        };
        let converted;
        let family = '';
        if (['c', 'f', 'k'].includes(from) && ['c', 'f', 'k'].includes(to)) {
          family = 'temperature';
          const c = from === 'c' ? val : from === 'f' ? ((val - 32) * 5) / 9 : val - 273.15;
          converted = to === 'c' ? c : to === 'f' ? (c * 9) / 5 + 32 : c + 273.15;
        } else {
          for (const [fam, table] of Object.entries(LINEAR)) {
            if (from in table && to in table) {
              family = fam;
              converted = (val * table[from]) / table[to];
              break;
            }
          }
        }
        if (converted === undefined) {
          throw new Error(`Unsupported unit conversion: '${args.from}' → '${args.to}'.`);
        }
        output = { value: val, from, to, family, result: Number(converted.toFixed(6)) };
        break;
      }
      case 'markdown_table': {
        const raw = String(args.data ?? '').trim();
        if (!raw) throw new Error("Missing required argument 'data'");
        const fmt = String(args.format || 'auto').toLowerCase();
        const maxRows = Math.max(1, Math.min(50, Number(args.maxRows || 25)));
        let rows = [];
        let headers = [];
        const tryJson = fmt === 'json' || (fmt === 'auto' && raw.startsWith('['));
        if (tryJson) {
          const arr = JSON.parse(raw);
          if (!Array.isArray(arr) || arr.length === 0) throw new Error('JSON input must be a non-empty array of objects.');
          headers = Array.from(new Set(arr.flatMap((o) => (o && typeof o === 'object' ? Object.keys(o) : []))));
          rows = arr.slice(0, maxRows).map((o) => headers.map((h) => String(o?.[h] ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')));
        } else {
          const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
          if (!lines.length) throw new Error('CSV input is empty.');
          headers = parseCsvLine(lines[0]).map((h) => h.replace(/\|/g, '\\|'));
          rows = lines.slice(1, maxRows + 1).map((l) => parseCsvLine(l).map((c) => c.replace(/\|/g, '\\|')));
        }
        const sep = headers.map(() => '---');
        const table = [`| ${headers.join(' | ')} |`, `| ${sep.join(' | ')} |`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
        output = { columns: headers.length, rowsRendered: rows.length, markdown: table };
        break;
      }
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
    return { toolName: name, success: true, output, error: null, durationMs: Date.now() - t0 };
  } catch (e) {
    return { toolName: name, success: false, output: {}, error: redactSecrets(String(e.message || e)), durationMs: Date.now() - t0 };
  }
}
