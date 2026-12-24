// Workflow validation (cycle detection, target verification, limits), variable interpolation,
// prompt-injection safe context framing, and bounded tool-assisted execution engine.
import { callOpenAiCompatible, resolveLlmConfig } from './llm.js';
import { redactSecrets, UNTRUSTED_DATA_BOUNDARY, wrapUntrusted } from './security.js';
import { execTool, TOOLS } from './tools.js';

export const MAX_WORKFLOW_STEPS = 25;
const MAX_CONTEXT_CHARS = 14_000;
const MAX_PER_STEP_CONTEXT_CHARS = 3_800;

function uid() {
  return crypto.randomUUID();
}

function nowIso() {
  return new Date().toISOString();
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
    if (typeof v === 'string') out[k] = interpolate(v, input, outputs);
    else if (v && typeof v === 'object' && !Array.isArray(v)) out[k] = interpolateObj(v, input, outputs);
    else out[k] = v;
  }
  return out;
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

export function validateWorkflowDefinition(wf) {
  const errors = [];
  if (!wf || typeof wf !== 'object') return { valid: false, errors: ['Workflow object is required.'] };
  if (!wf.name || !String(wf.name).trim()) errors.push('Workflow name is required.');
  if (!Array.isArray(wf.steps) || wf.steps.length === 0) {
    errors.push('Workflow must contain at least one step.');
    return { valid: false, errors };
  }
  if (wf.steps.length > MAX_WORKFLOW_STEPS) {
    errors.push(`Workflow exceeds maximum limit of ${MAX_WORKFLOW_STEPS} steps.`);
  }

  const ids = new Set();
  const idIndex = new Map();
  wf.steps.forEach((s, idx) => {
    if (!s?.id || !String(s.id).trim()) errors.push(`Step #${idx + 1} is missing an id.`);
    else if (ids.has(s.id)) errors.push(`Duplicate step id '${s.id}'.`);
    else { ids.add(s.id); idIndex.set(s.id, idx); }
    if (s?.type === 'TOOL_CALL' && (!s.toolName || !TOOLS.some((t) => t.name === s.toolName))) {
      errors.push(`Step '${s.id || idx + 1}' references unknown tool '${s.toolName || ''}'.`);
    }
    if ((s?.type === 'LLM_PROMPT' || s?.type === 'AGENT_TASK') && (!s.prompt || !String(s.prompt).trim())) {
      errors.push(`Step '${s.id || idx + 1}' (${s.type}) requires a non-empty prompt.`);
    }
  });

  // Cycle & forward-target check for CONDITION jumps
  wf.steps.forEach((s, idx) => {
    if (s?.type !== 'CONDITION') return;
    for (const key of ['nextStepOnTrue', 'nextStepOnFalse']) {
      const target = s[key];
      if (!target || !String(target).trim() || String(target).toUpperCase() === 'END') continue;
      if (!idIndex.has(target)) {
        errors.push(`Condition step '${s.id}' ${key} references unknown step '${target}'.`);
      } else if (idIndex.get(target) <= idx) {
        errors.push(`Cycle detected: condition step '${s.id}' jumps backward or to itself ('${target}').`);
      }
    }
  });

  return { valid: errors.length === 0, errors };
}

function buildStepContextSummary(stepOutputs, { preferAiSummary = false } = {}) {
  const entries = Object.entries(stepOutputs || {});
  const sections = [];
  const hasSynthesis =
    preferAiSummary &&
    entries.some(([, o]) => o && (typeof o.answer === 'string' || typeof o.response === 'string') && !o.mockMode);

  for (const [stepId, out] of entries) {
    const compact = out && typeof out === 'object' ? { ...out } : out;
    if (compact && typeof compact === 'object') {
      delete compact.trace;
      if (compact.rateLimited) compact.skippedDueToRateLimit = true;
      if (hasSynthesis && typeof compact.content === 'string' && compact.content.length > 400) {
        compact.content = `[Already analyzed by prior agent step; ${compact.content.length} chars omitted to conserve API quota]`;
      }
    }
    const serialized = redactSecrets(JSON.stringify(compact));
    sections.push(wrapUntrusted(`step_${stepId}`, truncate(serialized, MAX_PER_STEP_CONTEXT_CHARS)));
  }
  return truncate(sections.join('\n\n'), MAX_CONTEXT_CHARS);
}

async function runAgentLoop({ exec, stepDef, agent, taskPrompt, input, stepOutputs, env, toolCalls }) {
  const config = resolveLlmConfig(env);
  if (config.mode === 'error') throw new Error(config.error);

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

  if (config.isMock) {
    return {
      isMock: true,
      provider: 'mock-edge',
      model: config.model,
      stopReason: 'MOCK_MODE',
      iterations: 1,
      tokensUsed: 0,
      durationMs: Date.now() - startTime,
      answer: `[MOCK MODE — No real LLM API key configured]\n\nTask received:\n${taskPrompt}\n\nPrior step evidence keys: ${Object.keys(stepOutputs).join(', ') || 'none'}.\n\nAdd your API key in Settings (or configure LLM_API_KEY secret) to run real AI reasoning.`,
      trace: [{ iteration: 1, decision: 'mock_placeholder', note: 'LLM_API_KEY not configured' }],
    };
  }

  const messages = [
    {
      role: 'user',
      content: [
        `TASK:\n${taskPrompt}`,
        `WORKFLOW INPUT JSON:\n${wrapUntrusted('workflow_input', JSON.stringify(input || {}, null, 2))}`,
        contextSummary ? `PREVIOUS STEP OUTPUTS:\n${contextSummary}` : '',
        `CONSTRAINTS: maxSteps=${maxSteps}, tokenBudget=${tokenBudget}. Ground every claim in retrieved evidence. Never invent facts, files, or method names.`,
      ].filter(Boolean).join('\n\n'),
    },
  ];

  const sysPrompt = `${agent.systemPrompt || 'Use permitted tools to gather evidence and return a concise factual engineering analysis.'}\n\n${UNTRUSTED_DATA_BOUNDARY}`;

  for (let iteration = 1; iteration <= maxSteps; iteration++) {
    if (exec.cancelRequested) throw new Error('CANCELLED: Execution cancelled by user.');
    if (Date.now() - startTime > maxDurationMs) {
      throw new Error(`TIMEOUT: Agent exceeded maxDurationSeconds (${agent.maxDurationSeconds || 90}s).`);
    }
    if (totalTokens >= tokenBudget) {
      throw new Error(`TOKEN_BUDGET_EXCEEDED: Agent reached token budget (${totalTokens}/${tokenBudget}).`);
    }

    const remainingTokens = Math.max(128, Math.min(2400, tokenBudget - totalTokens));
    const resp = await callOpenAiCompatible({
      config,
      systemPrompt: sysPrompt,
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
        toolCalls.push({
          id: uid(),
          executionId: exec.id,
          stepId: stepDef.id,
          toolName: tc.name,
          argumentsJson: redactSecrets(JSON.stringify(tc.arguments)),
          resultJson: null,
          status: 'ERROR',
          errorMessage: denied,
          durationMs: 0,
          iteration,
          createdAt: nowIso(),
        });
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
        argumentsJson: redactSecrets(JSON.stringify(tc.arguments)),
        resultJson: toolRes.success ? redactSecrets(JSON.stringify(toolRes.output)) : null,
        status: toolRes.success ? 'SUCCESS' : 'ERROR',
        errorMessage: toolRes.error,
        durationMs: toolRes.durationMs,
        iteration,
        createdAt: nowIso(),
      });
      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: wrapUntrusted(
          `tool_${tc.name}`,
          truncate(toolRes.success ? JSON.stringify(toolRes.output) : `ERROR: ${toolRes.error}`, 6000)
        ),
      });
      trace.push({ iteration, decision: 'tool_call', tool: tc.name, status: toolRes.success ? 'SUCCESS' : 'ERROR', durationMs: toolRes.durationMs, tokens: resp.totalTokens });
    }
  }

  // Allow one final tool-free synthesis turn so gathered evidence isn't lost on maxSteps
  if (totalTokens < tokenBudget) {
    messages.push({
      role: 'user',
      content: `You have reached the tool-iteration limit (maxSteps=${maxSteps}). Synthesize your best complete, evidence-grounded answer now in clean Markdown using only the information already gathered. Explicitly note anything that could not be verified.`,
    });
    const finalResp = await callOpenAiCompatible({
      config,
      systemPrompt: sysPrompt,
      messages,
      tools: [],
      maxTokens: Math.max(256, Math.min(2400, tokenBudget - totalTokens)),
      modelOverride: agent.modelName,
    });
    totalTokens += finalResp.totalTokens;
    trace.push({ iteration: maxSteps + 1, decision: 'max_steps_synthesis', model: finalResp.model, tokens: finalResp.totalTokens });
    return {
      isMock: false,
      provider: finalResp.provider,
      model: finalResp.model,
      stopReason: 'MAX_STEPS_SYNTHESIZED',
      iterations: maxSteps,
      tokensUsed: totalTokens,
      durationMs: Date.now() - startTime,
      answer: finalResp.content,
      trace,
    };
  }

  throw new Error(`MAX_STEPS_REACHED: Agent stopped after reaching maxSteps limit (${maxSteps}).`);
}

function validateAndParseReport(rawContent, ctx, provider, model) {
  let jsonStr = String(rawContent || '').trim();
  const fenced = jsonStr.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) jsonStr = fenced[1].trim();
  const start = jsonStr.indexOf('{');
  const end = jsonStr.lastIndexOf('}');
  const fallbackTitle = ctx.fullName || ctx.repoUrl
    ? `Engineering Report: ${ctx.fullName || ctx.repoUrl}`
    : 'Task Output Report';
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(jsonStr.slice(start, end + 1));
      parsed.title ||= fallbackTitle;
      parsed.executiveSummary ||= String(rawContent).slice(0, 800);
      parsed.generatedAt ||= nowIso();
      parsed.provider ||= provider;
      parsed.model ||= model;
      parsed.dataSource ||= ctx.source || 'agent_execution';
      return parsed;
    } catch { /* fall through to prose wrapper */ }
  }
  return {
    title: fallbackTitle,
    executiveSummary: rawContent,
    generatedAt: nowIso(),
    provider,
    model,
    dataSource: ctx.source || 'agent_execution',
    keyFindings: ['Model returned formatted prose; full output preserved above.'],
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
    inputJson: redactSecrets(JSON.stringify(input || {})),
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
        payloadJson: redactSecrets(JSON.stringify(lastOutput)),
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
            argumentsJson: redactSecrets(JSON.stringify(resolvedConfig)),
            resultJson: res.success ? redactSecrets(JSON.stringify(res.output)) : null,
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
              response: `[MOCK MODE — No real LLM API key configured]\n\nResolved prompt:\n${resolvedPrompt}\n\nAdd your API key in Settings to execute this prompt with a real LLM.`,
              tokens: 0,
            };
          } else {
            const resp = await callOpenAiCompatible({
              config: llmCfg,
              systemPrompt: `You are AgentForge, a rigorous technical engineering assistant. Answer strictly based on provided inputs and retrieved step outputs.\n\n${UNTRUSTED_DATA_BOUNDARY}`,
              messages: [{ role: 'user', content: [resolvedPrompt, contextSummary ? `\n\nPREVIOUS STEP OUTPUTS:\n${contextSummary}` : ''].join('') }],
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
          else { exec.llmProvider = runRes.provider; exec.llmModel = runRes.model; }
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
          resolvedInputRecord = { provider: llmCfg.providerName, model: llmCfg.model, prompt: resolvedPrompt, contextStepIds: Object.keys(stepOutputs) };
          if (llmCfg.isMock) {
            usedMockAi = true;
            const report = {
              title: `[MOCK MODE] Unanalyzed Report Placeholder: ${repoMeta.fullName || input.repo_url || input.repoUrl || 'Repository'}`,
              generatedAt: nowIso(),
              provider: 'mock-edge',
              model: llmCfg.model,
              dataSource: repoMeta.source || 'none',
              executiveSummary: 'No real LLM API key is configured. Retrieved GitHub data is preserved in the timeline above, but NO AI code audit was generated.',
              keyFindings: ['Add your API key in Settings (or configure LLM_API_KEY secret) and re-run to generate a real evidence-grounded audit.'],
              recommendations: ['Do not treat mock-mode executions as completed AI analysis.'],
            };
            exec.reportJson = JSON.stringify(report);
            stepOut = { mockMode: true, validated: false, provider: 'mock-edge', report };
          } else {
            const resp = await callOpenAiCompatible({
              config: llmCfg,
              systemPrompt: `You are a principal software architect. Return valid JSON ONLY with keys: title, executiveSummary, repository, metrics, techStack, keyFindings, recommendations, generatedAt. Reference actual filenames and methods present in retrieved outputs. Never invent findings.\n\n${UNTRUSTED_DATA_BOUNDARY}`,
              messages: [{ role: 'user', content: `${resolvedPrompt}\n\nRETRIEVED EVIDENCE:\n${contextSummary}` }],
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

    es.inputJson = redactSecrets(JSON.stringify(resolvedInputRecord));
    es.durationMs = Date.now() - st0;
    es.tokensUsed = stepTokens;
    es.finishedAt = nowIso();
    exec.totalTokens += stepTokens;

    if (lastError) {
      const msg = redactSecrets(String(lastError.message || lastError));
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
    es.outputJson = redactSecrets(JSON.stringify(stepOut));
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
  exec.outputJson = redactSecrets(JSON.stringify(lastOutput));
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
