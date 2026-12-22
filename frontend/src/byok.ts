export interface ByokConfig {
  provider: 'auto' | 'openai' | 'mock';
  baseUrl: string;
  apiKey: string;
  model: string;
  githubToken: string;
}

const STORAGE_KEY = 'agentforge_byok';

export const LLM_PRESETS = [
  {
    id: 'groq-fast',
    label: 'Groq High-TPM (8B Instant)',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'llama-3.1-8b-instant',
  },
  {
    id: 'groq',
    label: 'Groq Quality (70B)',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile',
  },
  {
    id: 'gemini',
    label: 'Gemini Flash (Free tier)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-2.0-flash',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter Free',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'meta-llama/llama-3.3-70b-instruct:free',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
  },
];

export const DEFAULT_BYOK: ByokConfig = {
  provider: 'auto',
  baseUrl: 'https://api.groq.com/openai/v1',
  apiKey: '',
  model: 'llama-3.1-8b-instant',
  githubToken: '',
};

export function loadByokConfig(): ByokConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_BYOK };
    const parsed = JSON.parse(raw);
    return {
      provider: parsed.provider === 'openai' || parsed.provider === 'mock' ? parsed.provider : 'auto',
      baseUrl: typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim() ? parsed.baseUrl : DEFAULT_BYOK.baseUrl,
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
      model: typeof parsed.model === 'string' && parsed.model.trim() ? parsed.model : DEFAULT_BYOK.model,
      githubToken: typeof parsed.githubToken === 'string' ? parsed.githubToken : '',
    };
  } catch {
    return { ...DEFAULT_BYOK };
  }
}

export function saveByokConfig(cfg: ByokConfig): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({
    provider: cfg.provider,
    baseUrl: cfg.baseUrl.trim(),
    apiKey: cfg.apiKey.trim(),
    model: cfg.model.trim(),
    githubToken: cfg.githubToken.trim(),
  }));
}

export function clearByokConfig(): void {
  localStorage.removeItem(STORAGE_KEY);
}

export function buildByokHeaders(cfg: ByokConfig = loadByokConfig()): Record<string, string> {
  const headers: Record<string, string> = {};
  if (cfg.apiKey.trim()) {
    headers['X-AgentForge-LLM-Api-Key'] = cfg.apiKey.trim();
    headers['X-AgentForge-LLM-Provider'] = cfg.provider === 'mock' ? 'mock' : 'openai';
    if (cfg.baseUrl.trim()) headers['X-AgentForge-LLM-Base-Url'] = cfg.baseUrl.trim();
    if (cfg.model.trim()) headers['X-AgentForge-LLM-Model'] = cfg.model.trim();
  } else if (cfg.provider === 'mock') {
    headers['X-AgentForge-LLM-Provider'] = 'mock';
  }
  if (cfg.githubToken.trim()) {
    headers['X-AgentForge-GitHub-Token'] = cfg.githubToken.trim();
  }
  return headers;
}
