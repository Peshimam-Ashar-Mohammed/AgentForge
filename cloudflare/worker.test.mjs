import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import worker, {
  TOOLS,
  resolveLlmConfig,
  interpolate,
  evalMath,
  evalCondition,
  execTool,
  runWorkflow,
  validateWorkflowDefinition,
} from './worker.js';
import { clearGitHubCache, parseGitHubRef } from './src/github.js';
import { checkRateLimit, MAX_REQUEST_BODY_BYTES, redactSecrets } from './src/security.js';

function makeState() {
  return {
    agents: [
      {
        id: 'agent-1',
        name: 'Test Analyst',
        systemPrompt: 'Inspect tools before answering.',
        modelName: 'auto',
        maxSteps: 4,
        maxDurationSeconds: 30,
        maxRetries: 0,
        tokenBudget: 8000,
        allowedTools: ['github_repo', 'github_file', 'calculator', 'workflow_log'],
        active: true,
      },
    ],
    workflows: [],
    executions: [],
    steps: {},
    toolCalls: {},
    approvals: [],
    auditLogs: [],
  };
}

function jsonResponse(obj, status = 200, headers = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

describe('AgentForge 2.0 Cloudflare Worker Suite', () => {
  let originalFetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    clearGitHubCache();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('registers all 20 safe tools with permission tags', () => {
    assert.equal(TOOLS.length, 20);
    for (const t of TOOLS) {
      assert.ok(t.name && t.description && t.permission && t.timeoutMs > 0);
    }
    assert.ok(TOOLS.some((t) => t.name === 'web_research'));
    assert.ok(TOOLS.some((t) => t.name === 'regex_extract'));
    assert.ok(TOOLS.some((t) => t.name === 'unit_convert'));
    assert.ok(TOOLS.some((t) => t.name === 'markdown_table'));
  });

  it('parses GitHub HTTPS, .git, owner/repo, /tree/branch/subdir, and /blob/branch/path URLs', () => {
    assert.deepEqual(parseGitHubRef('https://github.com/Peshimam-Ashar-Mohammed/Filza-Interpreter.git'), {
      owner: 'Peshimam-Ashar-Mohammed',
      repo: 'Filza-Interpreter',
      fullName: 'Peshimam-Ashar-Mohammed/Filza-Interpreter',
      branch: null,
      path: null,
      kind: 'repo',
    });
    const tree = parseGitHubRef('https://github.com/owner/repo/tree/dev/src/core');
    assert.equal(tree.branch, 'dev');
    assert.equal(tree.path, 'src/core');
    assert.equal(tree.kind, 'tree');

    const blob = parseGitHubRef('https://github.com/owner/repo/blob/main/Interpreter.java');
    assert.equal(blob.branch, 'main');
    assert.equal(blob.path, 'Interpreter.java');
    assert.equal(blob.kind, 'blob');
  });

  it('redacts API keys, GitHub tokens, and Bearer headers', () => {
    const raw = 'Error with sk-1234567890abcdefghij and ghp_abcdefghijklmnopqrstuvwxyz1234 and Authorization: Bearer secretTokenValue123456';
    const clean = redactSecrets(raw);
    assert.equal(clean.includes('sk-1234567890'), false);
    assert.equal(clean.includes('ghp_abcdefgh'), false);
    assert.equal(clean.includes('secretTokenValue'), false);
    assert.match(clean, /\[REDACTED\]/);
  });

  it('validates workflows: catches cycles, unknown tools, and empty prompts', () => {
    const cycle = validateWorkflowDefinition({
      name: 'Cycle Test',
      steps: [
        { id: 's1', name: 'C1', type: 'CONDITION', condition: 'true', nextStepOnTrue: 's1' },
      ],
    });
    assert.equal(cycle.valid, false);
    assert.match(cycle.errors.join(' '), /Cycle detected/i);

    const badTool = validateWorkflowDefinition({
      name: 'Bad Tool',
      steps: [{ id: 's1', name: 'T1', type: 'TOOL_CALL', toolName: 'shell_exec' }],
    });
    assert.equal(badTool.valid, false);

    const valid = validateWorkflowDefinition({
      name: 'Valid Flow',
      steps: [
        { id: 's1', name: 'C1', type: 'CONDITION', condition: 'true', nextStepOnTrue: 's2', nextStepOnFalse: 'END' },
        { id: 's2', name: 'L1', type: 'TOOL_CALL', toolName: 'workflow_log' },
      ],
    });
    assert.equal(valid.valid, true);
  });

  it('serves /health and /api/v1/templates with security headers and X-Request-Id', async () => {
    const hRes = await worker.fetch(new Request('https://agentforge.test/health'), {});
    assert.equal(hRes.status, 200);
    assert.equal(hRes.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.ok(hRes.headers.get('X-Request-Id'));
    const hBody = await hRes.json();
    assert.equal(hBody.status, 'ok');
    assert.equal(hBody.version, '2.2.0');
    assert.equal(hBody.toolsRegistered, 20);

    const tRes = await worker.fetch(new Request('https://agentforge.test/api/v1/templates'), {});
    const templates = await tRes.json();
    assert.equal(templates.length, 7);
  });

  it('resolves provider config and refuses silent fallback when openai key missing', async () => {
    assert.equal(resolveLlmConfig({}).isMock, true);
    assert.equal(resolveLlmConfig({ LLM_PROVIDER: 'openai' }).mode, 'error');

    const exec = await runWorkflow(
      makeState(),
      { id: 'wf-fail', name: 'No Key', steps: [{ id: 'p1', name: 'Prompt', type: 'LLM_PROMPT', prompt: 'Hi', maxRetries: 0 }] },
      {},
      'test',
      { LLM_PROVIDER: 'openai' }
    );
    assert.equal(exec.status, 'FAILED');
    assert.match(exec.errorMessage, /LLM_API_KEY/);
  });

  it('handles 401 auth errors, 429 retry backoff, and hides keys', async () => {
    let tries = 0;
    globalThis.fetch = async () => {
      tries++;
      if (tries === 1) return jsonResponse({ error: { message: 'Please try again in 20ms' } }, 429);
      return jsonResponse({ model: 'groq-fast', choices: [{ message: { content: 'OK after retry' } }], usage: { total_tokens: 20 } });
    };
    const state = makeState();
    const exec = await runWorkflow(
      state,
      { id: 'wf-r', name: 'Retry', steps: [{ id: 'p1', name: 'Prompt', type: 'LLM_PROMPT', prompt: 'Go', maxRetries: 0 }] },
      {},
      'test',
      { LLM_API_KEY: 'sk-secret-key-1234567890' }
    );
    assert.equal(exec.status, 'COMPLETED');
    assert.equal(tries, 2);

    globalThis.fetch = async () => jsonResponse({ error: { message: 'Bad key sk-secret-key-1234567890' } }, 401);
    const badExec = await runWorkflow(
      makeState(),
      { id: 'wf-401', name: 'Auth', steps: [{ id: 'p1', name: 'Prompt', type: 'LLM_PROMPT', prompt: 'Go', maxRetries: 0 }] },
      {},
      'test',
      { LLM_PROVIDER: 'openai', LLM_API_KEY: 'sk-secret-key-1234567890' }
    );
    assert.equal(badExec.status, 'FAILED');
    assert.equal(badExec.errorMessage.includes('sk-secret-key-1234567890'), false);
  });

  it('supports new developer & data tools: url_validate, text_diff, csv_inspect, json_transform', async () => {
    const okUrl = await execTool('url_validate', { url: 'https://api.github.com/repos/o/r' });
    assert.equal(okUrl.output.valid, true);
    const badUrl = await execTool('url_validate', { url: 'http://169.254.169.254/latest' });
    assert.equal(badUrl.output.valid, false);

    const diff = await execTool('text_diff', { before: 'a\nb', after: 'b\nc' });
    assert.equal(diff.output.addedCount, 1);
    assert.equal(diff.output.removedCount, 1);

    const csv = await execTool('csv_inspect', { csv: 'name,score\nalpha,10\nbeta,20' });
    assert.equal(csv.output.rowCount, 2);
    assert.equal(csv.output.profile[1].inferredType, 'number');

    const jt = await execTool('json_transform', {
      input: JSON.stringify([{ name: 'a', ok: true, extra: 1 }, { name: 'b', ok: false, extra: 2 }]),
      pickKeys: 'name,ok',
      filterKey: 'ok',
      filterValue: 'true',
    });
    assert.equal(jt.output.outputCount, 1);
    assert.deepEqual(jt.output.result[0], { name: 'a', ok: true });
  });

  it('executes github_readme case fallback, actionable 404 hint, and tool-assisted AGENT_TASK loop', async () => {
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.endsWith('/ReadMe.txt')) return new Response('# Filza Docs', { status: 200 });
      if (u.includes('src/Missing.java')) return new Response('Not Found', { status: 404 });
      if (u.includes('/chat/completions')) {
        return jsonResponse({
          model: 'agent-m',
          choices: [{ message: { content: 'Verified grounded answer.' }, finish_reason: 'stop' }],
          usage: { total_tokens: 45 },
        });
      }
      return new Response('Not Found', { status: 404 });
    };

    const rm = await execTool('github_readme', { repoUrl: 'owner/repo' });
    assert.equal(rm.success, true);
    assert.equal(rm.output.path, 'ReadMe.txt');

    const missing = await execTool('github_file', { repoUrl: 'owner/repo', path: 'src/Missing.java' });
    assert.equal(missing.success, false);
    assert.match(missing.error, /github_tree/);

    const state = makeState();
    const exec = await runWorkflow(
      state,
      { id: 'wf-ag', name: 'Agent', steps: [{ id: 'a1', name: 'Analyze', type: 'AGENT_TASK', agentId: 'agent-1', prompt: 'Review {{input.repo_url}}', maxRetries: 0 }] },
      { repo_url: 'https://github.com/o/r' },
      'test',
      { LLM_API_KEY: 'sk-ok' }
    );
    assert.equal(exec.status, 'COMPLETED');
    assert.equal(exec.totalTokens, 45);
    assert.equal(interpolate('{{input.x}}', { x: 9 }, {}), '9');
    assert.equal(evalMath('(2+3)*4'), 20);
    assert.equal(evalCondition('{{input.n}} > 5', { n: 10 }, {}), true);
  });

  it('supports singleStepId, fresh-isolate workflow run, and honest COMPLETED_MOCK status', async () => {
    const wf = {
      id: 'wf-multi',
      name: 'Multi',
      steps: [
        { id: 's1', name: 'Log', type: 'TOOL_CALL', toolName: 'workflow_log', config: { message: 'one' }, maxRetries: 0 },
        { id: 's2', name: 'Math', type: 'TOOL_CALL', toolName: 'calculator', config: { expression: '7 * 8' }, maxRetries: 0 },
      ],
    };
    const singleRes = await worker.fetch(
      new Request('https://agentforge.test/api/v1/workflows/wf-multi/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workflow: wf, singleStepId: 's2' }),
      }),
      {}
    );
    const singleBody = await singleRes.json();
    assert.equal(singleBody.status, 'COMPLETED');
    assert.equal(singleBody._detail.steps.length, 1);
    assert.match(singleBody._detail.steps[0].outputJson, /56/);

    const mockExec = await runWorkflow(
      makeState(),
      { id: 'wf-m', name: 'Mock', steps: [{ id: 'p1', name: 'Prompt', type: 'LLM_PROMPT', prompt: 'Custom', maxRetries: 0 }] },
      {},
      'test',
      {}
    );
    assert.equal(mockExec.status, 'COMPLETED_MOCK');
    assert.equal(mockExec.mockExecution, true);
  });

  it('returns subsystem health checks and hardened security headers', async () => {
    const res = await worker.fetch(new Request('https://agentforge.test/health'), {});
    assert.equal(res.status, 200);
    assert.ok(res.headers.get('X-Request-Id'));
    assert.match(res.headers.get('Content-Security-Policy') || '', /default-src 'none'/);
    assert.match(res.headers.get('Strict-Transport-Security') || '', /max-age=/);
    assert.match(res.headers.get('Permissions-Policy') || '', /camera=\(\)/);
    const body = await res.json();
    assert.equal(body.version, '2.2.0');
    assert.equal(body.checks.app.status, 'ok');
    assert.equal(body.checks.llm.status, 'mock');
    assert.equal(body.checks.github.status, 'public_only');
    assert.equal(body.checks.backend.status, 'not_configured');
    assert.equal(body.checks.persistence.status, 'ephemeral_edge');
  });

  it('rejects oversized payloads (413), malformed JSON (400), and enforces rate limits', async () => {
    const bigBody = JSON.stringify({ name: 'Huge', data: 'x'.repeat(MAX_REQUEST_BODY_BYTES + 100) });
    const res413 = await worker.fetch(
      new Request('https://agentforge.test/api/v1/workflows/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: bigBody,
      }),
      {}
    );
    assert.equal(res413.status, 413);

    const res400 = await worker.fetch(
      new Request('https://agentforge.test/api/v1/workflows/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{bad json',
      }),
      {}
    );
    assert.equal(res400.status, 400);

    const optRes = await worker.fetch(
      new Request('https://agentforge.test/api/v1/workflows', { method: 'OPTIONS' }),
      {}
    );
    assert.equal(optRes.status, 204);

    const rlKey = `test-ip-${Date.now()}`;
    assert.equal(checkRateLimit(rlKey, 2, 60_000).allowed, true);
    assert.equal(checkRateLimit(rlKey, 2, 60_000).allowed, true);
    assert.equal(checkRateLimit(rlKey, 2, 60_000).allowed, false);
  });

  it('executes general-purpose tools: web_research, regex_extract (with ReDoS guard), unit_convert, and markdown_table', async () => {
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes('wikipedia.org')) {
        return jsonResponse({ query: { search: [{ title: 'WebAssembly', snippet: 'Portable <b>binary</b> format' }] } });
      }
      if (u.includes('hn.algolia.com')) {
        return jsonResponse({ hits: [{ objectID: '42', title: 'Wasm Component Model', url: 'https://example.org/wasm', points: 120 }] });
      }
      return new Response('Not Found', { status: 404 });
    };

    const wr = await execTool('web_research', { query: 'WebAssembly', limit: 2 });
    assert.equal(wr.success, true);
    assert.equal(wr.output.wikipedia.length, 1);
    assert.equal(wr.output.wikipedia[0].snippet, 'Portable binary format');
    assert.equal(wr.output.hackernews[0].points, 120);

    const rx = await execTool('regex_extract', { text: 'Email ops@test.dev and https://agentforge.dev on 2026-12-24', preset: 'emails' });
    assert.equal(rx.success, true);
    assert.deepEqual(rx.output.matches, ['ops@test.dev']);

    const redos = await execTool('regex_extract', { text: 'aaaa', preset: 'custom', pattern: '(a+)+' });
    assert.equal(redos.success, false);
    assert.match(redos.error, /ReDoS/);

    const uc = await execTool('unit_convert', { value: 4.5, from: 'TB', to: 'GB' });
    assert.equal(uc.success, true);
    assert.equal(uc.output.result, 4608);

    const temp = await execTool('unit_convert', { value: 100, from: 'C', to: 'F' });
    assert.equal(temp.success, true);
    assert.equal(temp.output.result, 212);

    const tbl = await execTool('markdown_table', { data: '[{"svc":"api|v1","err":2}]' });
    assert.equal(tbl.success, true);
    assert.match(tbl.output.markdown, /api\\\|v1/);
  });

  it('executes arbitrary non-GitHub tasks via POST /api/v1/tasks/run with dynamic tool calls', async () => {
    let calls = 0;
    globalThis.fetch = async (url) => {
      assert.match(String(url), /\/chat\/completions$/);
      calls++;
      if (calls === 1) {
        return jsonResponse({
          model: 'test-model',
          choices: [{
            message: {
              role: 'assistant',
              tool_calls: [{ id: 'tc1', function: { name: 'unit_convert', arguments: JSON.stringify({ value: 2, from: 'GB', to: 'MB' }) } }],
            },
            finish_reason: 'tool_calls',
          }],
          usage: { total_tokens: 50 },
        });
      }
      return jsonResponse({
        model: 'test-model',
        choices: [{ message: { content: '2 GB equals **2048 MB**.' }, finish_reason: 'stop' }],
        usage: { total_tokens: 40 },
      });
    };

    const res = await worker.fetch(
      new Request('https://agentforge.test/api/v1/tasks/run', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-AgentForge-LLM-Api-Key': 'sk-task-test-key-123456',
          'X-AgentForge-LLM-Model': 'test-model',
        },
        body: JSON.stringify({ prompt: 'Convert 2 GB to MB and explain.', allowedTools: ['unit_convert', 'calculator'] }),
      }),
      {}
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'COMPLETED');
    assert.equal(body.totalTokens, 90);
    assert.equal(body._detail.toolCalls.length, 1);
    assert.equal(body._detail.toolCalls[0].toolName, 'unit_convert');
    assert.match(body._detail.steps[0].outputJson, /2048 MB/);
  });
});
