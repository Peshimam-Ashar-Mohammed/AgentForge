// Provider-independent OpenAI-compatible LLM adapter with retry, backoff, jitter, and BYOK headers.
import { redactSecrets, validateLlmBaseUrl } from './security.js';

const MAX_LLM_RETRIES = 2;
const MAX_RETRY_WAIT_MS = 20_000;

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
      return {
        mode: 'error',
        configuredMode,
        providerName: 'openai-compatible',
        model,
        baseUrl,
        apiKey: '',
        hasApiKey: false,
        timeoutSeconds,
        isMock: false,
        error: 'LLM_PROVIDER is set to openai, but LLM_API_KEY is not configured. Refusing to silently fall back to mock.',
      };
    }
    return { mode: 'openai', configuredMode, providerName: 'openai-compatible', model, baseUrl, apiKey, hasApiKey: true, timeoutSeconds, isMock: false };
  }
  if (hasApiKey) {
    return { mode: 'openai', configuredMode, providerName: 'openai-compatible', model, baseUrl, apiKey, hasApiKey: true, timeoutSeconds, isMock: false };
  }
  return { mode: 'mock', configuredMode, providerName: 'mock-edge', model: 'mock-edge-v1', baseUrl, apiKey: '', hasApiKey: false, timeoutSeconds, isMock: true };
}

export function withByokEnv(request, baseEnv = {}) {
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

function parseRetryWaitMs(resp, detailText, attempt) {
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
  // Exponential backoff with small jitter
  const base = 1000 * Math.pow(2, attempt);
  return Math.min(MAX_RETRY_WAIT_MS, base + Math.floor(Math.random() * 400));
}

export async function callOpenAiCompatible({ config, systemPrompt, messages, tools, maxTokens = 1400, modelOverride }) {
  if (!config.hasApiKey) {
    throw new Error('OpenAI-compatible provider requires LLM_API_KEY.');
  }
  const model = modelOverride && modelOverride !== 'auto' ? modelOverride : config.model;
  const payload = {
    model,
    messages: [...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []), ...messages],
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
          detail = redactSecrets(errBody?.error?.message || '');
        } catch { /* ignore */ }

        if (resp.status === 401 || resp.status === 403) {
          throw new Error(`LLM authentication failed (HTTP ${resp.status}). Verify LLM_API_KEY.${detail ? ' ' + detail : ''}`);
        }
        if (resp.status === 429 && attempt < MAX_LLM_RETRIES) {
          await new Promise((r) => setTimeout(r, parseRetryWaitMs(resp, detail, attempt)));
          continue;
        }
        if (resp.status === 429) {
          throw new Error(`LLM rate limit exceeded (HTTP 429). Try Groq 'llama-3.1-8b-instant' for higher free TPM.${detail ? ' ' + detail : ''}`);
        }
        if (resp.status >= 500 && attempt < MAX_LLM_RETRIES) {
          await new Promise((r) => setTimeout(r, parseRetryWaitMs(resp, '', attempt)));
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
      const parsedCalls = [];
      for (const tc of Array.isArray(msg.tool_calls) ? msg.tool_calls : []) {
        const name = tc?.function?.name;
        if (!name) continue;
        let args = {};
        try {
          args = typeof tc.function.arguments === 'string'
            ? JSON.parse(tc.function.arguments || '{}')
            : tc.function.arguments || {};
        } catch {
          args = {};
        }
        parsedCalls.push({ id: tc.id || crypto.randomUUID(), name, arguments: args });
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
      throw new Error(redactSecrets(e.message || String(e)));
    } finally {
      clearTimeout(timer);
    }
  }
}
