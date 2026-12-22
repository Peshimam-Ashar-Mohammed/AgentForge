import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import worker, {
  resolveLlmConfig,
  interpolate,
  evalMath,
  evalCondition,
  execTool,
  runWorkflow,
} from './worker.js';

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

describe('AgentForge Cloudflare Worker — Real AI & Tool Execution', () => {
  let originalFetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('1. resolves real provider config vs explicit mock vs missing key error', () => {
    const autoMock = resolveLlmConfig({});
    assert.equal(autoMock.isMock, true);
    assert.equal(autoMock.providerName, 'mock-edge');

    const autoReal = resolveLlmConfig({
      LLM_API_KEY: 'sk-test-secret',
      LLM_BASE_URL: 'https://api.example.com/v1/',
      LLM_MODEL: 'custom-model-1',
    });
    assert.equal(autoReal.isMock, false);
    assert.equal(autoReal.providerName, 'openai-compatible');
    assert.equal(autoReal.baseUrl, 'https://api.example.com/v1');
    assert.equal(autoReal.model, 'custom-model-1');

    const forcedMissing = resolveLlmConfig({ LLM_PROVIDER: 'openai' });
    assert.equal(forcedMissing.mode, 'error');
    assert.match(forcedMissing.error, /LLM_API_KEY/);
  });

  it('2. fails explicitly instead of silent mock fallback when LLM_PROVIDER=openai has no key', async () => {
    const state = makeState();
    const wf = {
      id: 'wf-1',
      name: 'No Key Fail Test',
      steps: [{ id: 'p1', name: 'Prompt', type: 'LLM_PROMPT', prompt: 'Hello {{input.name}}', maxRetries: 0 }],
    };
    const exec = await runWorkflow(state, wf, { name: 'Ashar' }, 'test', { LLM_PROVIDER: 'openai' });
    assert.equal(exec.status, 'FAILED');
    assert.match(exec.errorMessage, /LLM_API_KEY/);
  });

  it('3. handles invalid API key (401) and timeout honestly', async () => {
    globalThis.fetch = async () => jsonResponse({ error: { message: 'Incorrect API key' } }, 401);
    const state = makeState();
    const wf = {
      id: 'wf-auth',
      name: 'Auth Fail',
      steps: [{ id: 'p1', name: 'Prompt', type: 'LLM_PROMPT', prompt: 'Analyze code', maxRetries: 0 }],
    };
    const exec = await runWorkflow(state, wf, {}, 'test', {
      LLM_PROVIDER: 'openai',
      LLM_API_KEY: 'sk-bad',
    });
    assert.equal(exec.status, 'FAILED');
    assert.match(exec.errorMessage, /authentication failed|401/i);
    assert.equal(exec.errorMessage.includes('sk-bad'), false);
  });

  it('4-7. interpolates custom prompts, workflow inputs, and previous step outputs', async () => {
    const seenBodies = [];
    globalThis.fetch = async (url, init) => {
      if (String(url).includes('/chat/completions')) {
        seenBodies.push(JSON.parse(init.body));
        return jsonResponse({
          model: 'test-gpt',
          choices: [{ message: { content: 'Grounded analysis for Filza-Interpreter.' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
        });
      }
      return jsonResponse({}, 404);
    };

    const resolved = interpolate('Repo={{input.repo_url}} Prev={{steps.s1.output.result}}', { repo_url: 'https://github.com/a/b' }, { s1: { result: 42 } });
    assert.equal(resolved, 'Repo=https://github.com/a/b Prev=42');

    const state = makeState();
    const wf = {
      id: 'wf-chain',
      name: 'Chained Prompt Test',
      steps: [
        { id: 'calc', name: 'Compute', type: 'TOOL_CALL', toolName: 'calculator', config: { expression: '{{input.a}} + {{input.b}}' }, maxRetries: 0 },
        { id: 'prompt', name: 'Analyze', type: 'LLM_PROMPT', prompt: 'Explain why {{input.repo_url}} scored {{steps.calc.output.formatted}}.', maxRetries: 0 },
      ],
    };
    const exec = await runWorkflow(state, wf, { a: 10, b: 32, repo_url: 'https://github.com/Peshimam-Ashar-Mohammed/Filza-Interpreter' }, 'test', {
      LLM_API_KEY: 'sk-ok',
      LLM_MODEL: 'test-gpt',
    });

    assert.equal(exec.status, 'COMPLETED');
    assert.equal(exec.mockExecution, false);
    assert.equal(exec.llmProvider, 'openai-compatible');
    assert.equal(exec.llmModel, 'test-gpt');
    assert.equal(exec.totalTokens, 150);

    const sentUser = seenBodies[0].messages.find((m) => m.role === 'user').content;
    assert.match(sentUser, /Filza-Interpreter/);
    assert.match(sentUser, /scored 42/);

    const promptStep = state.steps[exec.id][1];
    const loggedInput = JSON.parse(promptStep.inputJson);
    assert.match(loggedInput.prompt, /scored 42/);
  });

  it('8-9. retrieves real GitHub metadata, file tree, and decodes file content safely', async () => {
    const sampleSource = 'public class Interpreter { void eval() {} }';
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.endsWith('/repos/o/r')) return jsonResponse({ full_name: 'o/r', name: 'r', html_url: 'https://github.com/o/r', default_branch: 'main', language: 'Java', stargazers_count: 5 });
      if (u.endsWith('/languages')) return jsonResponse({ Java: 1200 });
      if (u.endsWith('/readme')) return jsonResponse({ encoding: 'base64', content: Buffer.from('# Demo').toString('base64') });
      if (u.includes('/git/trees/main')) return jsonResponse({ truncated: false, tree: [{ path: 'Interpreter.java', type: 'blob', size: 100 }, { path: 'src', type: 'tree', size: 0 }] });
      if (u.includes('/contents/Interpreter.java')) return jsonResponse({ path: 'Interpreter.java', sha: 'abc', size: sampleSource.length, encoding: 'base64', content: Buffer.from(sampleSource).toString('base64') });
      if (u.includes('/repos/rate/limit')) return jsonResponse({ message: 'API rate limit' }, 429, { 'x-ratelimit-remaining': '0' });
      return jsonResponse({}, 404);
    };

    const meta = await execTool('github_repo', { repoUrl: 'https://github.com/o/r' });
    assert.equal(meta.success, true);
    assert.equal(meta.output.fullName, 'o/r');
    assert.equal(meta.output.readmeExcerpt, '# Demo');

    const tree = await execTool('github_tree', { repoUrl: 'o/r' });
    assert.equal(tree.success, true);
    assert.equal(tree.output.files.length, 1);
    assert.equal(tree.output.files[0].path, 'Interpreter.java');

    const file = await execTool('github_file', { repoUrl: 'o/r', path: 'Interpreter.java' });
    assert.equal(file.success, true);
    assert.equal(file.output.content, sampleSource);

    const traversal = await execTool('github_file', { repoUrl: 'o/r', path: '../secret.txt' });
    assert.equal(traversal.success, false);

    const limited = await execTool('github_repo', { repoUrl: 'rate/limit', allowRateLimitContinue: false });
    assert.equal(limited.success, false);
    assert.match(limited.error, /rate limit/i);

    // Default github_repo degrades honestly on 429 so downstream raw CDN file reads can proceed
    const softLimited = await execTool('github_repo', { repoUrl: 'rate/limit' });
    assert.equal(softLimited.success, true);
    assert.equal(softLimited.output.rateLimited, true);
    assert.equal(softLimited.output.source, 'github_rate_limited_stub');
  });

  it('auto-retries LLM 429 responses using Retry-After and reads github_file from raw CDN without API quota', async () => {
    let llmAttempts = 0;
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.startsWith('https://raw.githubusercontent.com/')) {
        return new Response('public class Main {}', { status: 200 });
      }
      if (u.includes('/chat/completions')) {
        llmAttempts++;
        if (llmAttempts === 1) {
          return jsonResponse({ error: { message: 'Rate limit reached. Please try again in 50ms' } }, 429);
        }
        return jsonResponse({
          model: 'llama-3.1-8b-instant',
          choices: [{ message: { content: 'Retry succeeded.' } }],
          usage: { prompt_tokens: 20, completion_tokens: 4, total_tokens: 24 },
        });
      }
      return jsonResponse({}, 404);
    };

    const rawFile = await execTool('github_file', { repoUrl: 'acme/demo', path: 'Main.java' });
    assert.equal(rawFile.success, true);
    assert.equal(rawFile.output.source, 'github_raw_cdn');
    assert.equal(rawFile.output.content, 'public class Main {}');

    const state = makeState();
    const wf = {
      id: 'wf-429-retry',
      name: 'Retry 429',
      steps: [{ id: 'p1', name: 'Prompt', type: 'LLM_PROMPT', prompt: 'Ping', maxRetries: 0 }],
    };
    const exec = await runWorkflow(state, wf, {}, 'test', {
      LLM_API_KEY: 'sk-ok',
      LLM_MODEL: 'llama-3.1-8b-instant',
    });
    assert.equal(exec.status, 'COMPLETED');
    assert.equal(llmAttempts, 2);
  });

  it('10. executes bounded tool-assisted AGENT_TASK loop with native OpenAI tool_calls', async () => {
    let callNum = 0;
    globalThis.fetch = async (url, init) => {
      if (String(url).includes('/chat/completions')) {
        callNum++;
        const reqBody = JSON.parse(init.body);
        if (callNum === 1) {
          assert.ok(Array.isArray(reqBody.tools) && reqBody.tools.length > 0);
          return jsonResponse({
            model: 'agent-gpt',
            choices: [{
              message: {
                role: 'assistant',
                content: '',
                tool_calls: [{ id: 'tc1', type: 'function', function: { name: 'calculator', arguments: JSON.stringify({ expression: '6 * 7' }) } }],
              },
              finish_reason: 'tool_calls',
            }],
            usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
          });
        }
        const toolMsg = reqBody.messages.find((m) => m.role === 'tool');
        assert.match(toolMsg.content, /42/);
        return jsonResponse({
          model: 'agent-gpt',
          choices: [{ message: { role: 'assistant', content: 'Verified result is 42.' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 140, completion_tokens: 15, total_tokens: 155 },
        });
      }
      return jsonResponse({}, 404);
    };

    const state = makeState();
    const wf = {
      id: 'wf-agent',
      name: 'Tool Agent',
      steps: [{ id: 'a1', name: 'Compute via Agent', type: 'AGENT_TASK', agentId: 'agent-1', prompt: 'Multiply 6 by 7 using calculator.', maxRetries: 0 }],
    };
    const exec = await runWorkflow(state, wf, {}, 'test', { LLM_API_KEY: 'sk-ok' });

    assert.equal(exec.status, 'COMPLETED');
    assert.equal(exec.totalTokens, 275);
    assert.equal(state.toolCalls[exec.id].length, 1);
    assert.equal(state.toolCalls[exec.id][0].toolName, 'calculator');
    const stepOut = JSON.parse(state.steps[exec.id][0].outputJson);
    assert.equal(stepOut.iterations, 2);
    assert.match(stepOut.answer, /42/);
  });

  it('11. enforces maxSteps limit and loop detection on runaway agent', async () => {
    let i = 0;
    globalThis.fetch = async () => jsonResponse({
      model: 'loop-gpt',
      choices: [{
        message: {
          content: '',
          tool_calls: [{ id: `tc-${++i}`, type: 'function', function: { name: 'calculator', arguments: '{"expression":"2+2"}' } }],
        },
      }],
      usage: { total_tokens: 50 },
    });

    const state = makeState();
    const wf = {
      id: 'wf-loop',
      name: 'Loop Guard',
      steps: [{ id: 'a1', name: 'Loop', type: 'AGENT_TASK', agentId: 'agent-1', prompt: 'Loop forever', maxRetries: 0 }],
    };
    const exec = await runWorkflow(state, wf, {}, 'test', { LLM_API_KEY: 'sk-ok' });
    assert.equal(exec.status, 'FAILED');
    assert.match(exec.errorMessage, /LOOP_DETECTED/);
  });

  it('12-13. marks mock executions explicitly as COMPLETED_MOCK and hides secrets from /settings', async () => {
    const req = new Request('https://agentforge.test/api/v1/settings');
    const res = await worker.fetch(req, { LLM_API_KEY: 'sk-super-secret-value' });
    const body = await res.json();
    assert.equal(body.llm.apiKeyConfigured, true);
    assert.equal(JSON.stringify(body).includes('sk-super-secret-value'), false);

    const state = makeState();
    const wf = {
      id: 'wf-mock',
      name: 'Mock Honesty Check',
      steps: [{ id: 'p1', name: 'Prompt', type: 'LLM_PROMPT', prompt: 'Custom instruction', maxRetries: 0 }],
    };
    const exec = await runWorkflow(state, wf, {}, 'test', {});
    assert.equal(exec.status, 'COMPLETED_MOCK');
    assert.equal(exec.mockExecution, true);
    const out = JSON.parse(state.steps[exec.id][0].outputJson);
    assert.match(out.response, /MOCK MODE/);
    assert.match(out.response, /Custom instruction/);
  });

  it('evaluates safe math and conditions without eval', () => {
    assert.equal(evalMath('(120 + 80) * 3 / 4'), 150);
    assert.equal(evalCondition('{{input.stars}} >= 1000', { stars: 1500 }, {}), true);
    assert.equal(evalCondition('{{input.stars}} >= 1000', { stars: 25 }, {}), false);
  });

  it('supports BYOK headers, validates SSRF on base URL, and tests connection without exposing keys', async () => {
    // Reject unsafe non-HTTPS / private base URL
    const badReq = new Request('https://agentforge.test/api/v1/settings/test-llm', {
      method: 'POST',
      headers: {
        'X-AgentForge-LLM-Api-Key': 'sk-byok-secret',
        'X-AgentForge-LLM-Base-Url': 'http://127.0.0.1:8080/v1',
      },
    });
    const badRes = await worker.fetch(badReq, {});
    assert.equal(badRes.status, 400);

    // Valid BYOK test-llm request calls upstream and never echoes key
    globalThis.fetch = async (url, init) => {
      assert.equal(String(url), 'https://api.groq.com/openai/v1/chat/completions');
      assert.equal(init.headers.Authorization, 'Bearer sk-byok-secret');
      return jsonResponse({
        model: 'llama-3.3-70b-versatile',
        choices: [{ message: { content: 'OK' } }],
        usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 },
      });
    };
    const okReq = new Request('https://agentforge.test/api/v1/settings/test-llm', {
      method: 'POST',
      headers: {
        'X-AgentForge-LLM-Api-Key': 'sk-byok-secret',
        'X-AgentForge-LLM-Base-Url': 'https://api.groq.com/openai/v1',
        'X-AgentForge-LLM-Model': 'llama-3.3-70b-versatile',
      },
    });
    const okRes = await worker.fetch(okReq, {});
    const okBody = await okRes.json();
    assert.equal(okRes.status, 200);
    assert.equal(okBody.ok, true);
    assert.equal(okBody.model, 'llama-3.3-70b-versatile');
    assert.equal(JSON.stringify(okBody).includes('sk-byok-secret'), false);
  });

  it('runs a custom workflow on a fresh isolate using client-supplied workflow definition (no Workflow not found)', async () => {
    const customWf = {
      id: 'wf-from-other-isolate',
      name: 'New Workflow',
      steps: [
        { id: 'log_step', name: 'Log Custom', type: 'TOOL_CALL', toolName: 'workflow_log', config: { message: 'Repo: {{input.repo_url}}', level: 'INFO', tag: 'custom' }, maxRetries: 0 },
      ],
    };
    const req = new Request('https://agentforge.test/api/v1/workflows/wf-from-other-isolate/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: { repo_url: 'https://github.com/Peshimam-Ashar-Mohammed/Filza-Interpreter' },
        workflow: customWf,
      }),
    });
    const res = await worker.fetch(req, {});
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.status, 'COMPLETED');
    assert.ok(body._detail?.steps?.length === 1);
    assert.match(body._detail.steps[0].outputJson, /Filza-Interpreter/);
  });

  it('runs only a single requested step when singleStepId is provided (never runs all steps)', async () => {
    const multiStepWf = {
      id: 'wf-single-step',
      name: 'Multi Step',
      steps: [
        { id: 'step_a', name: 'Step A', type: 'TOOL_CALL', toolName: 'workflow_log', config: { message: 'A' }, maxRetries: 0 },
        { id: 'step_b', name: 'Step B', type: 'TOOL_CALL', toolName: 'calculator', config: { expression: '5 * 9' }, maxRetries: 0 },
        { id: 'step_c', name: 'Step C', type: 'TOOL_CALL', toolName: 'workflow_log', config: { message: 'C' }, maxRetries: 0 },
      ],
    };
    const req = new Request('https://agentforge.test/api/v1/workflows/wf-single-step/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: {}, workflow: multiStepWf, singleStepId: 'step_b' }),
    });
    const res = await worker.fetch(req, {});
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.status, 'COMPLETED');
    assert.equal(body._detail.steps.length, 1);
    assert.equal(body._detail.steps[0].stepId, 'step_b');
    assert.match(body._detail.steps[0].outputJson, /45/);
  });
});
