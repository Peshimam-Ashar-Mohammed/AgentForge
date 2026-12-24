import type {
  AgentDto,
  ExecutionDetail,
  SavedPrompt,
  WorkflowDto,
  WorkflowExecution,
  WorkflowVersionSnapshot,
} from './types';

// Lightweight client-side persistence so custom workflows, agents, and execution
// history survive Cloudflare Worker isolate restarts / PoP switches on the Free Tier.
// API keys are NEVER stored here (see byok.ts).

const WF_KEY = 'agentforge_edge_workflows';
const WF_DELETED_KEY = 'agentforge_edge_deleted_workflows';
const WF_VERSIONS_KEY = 'agentforge_workflow_versions';
const PROMPTS_KEY = 'agentforge_prompt_library';
const AGENT_KEY = 'agentforge_edge_agents';
const AGENT_DELETED_KEY = 'agentforge_edge_deleted_agents';
const EXEC_KEY = 'agentforge_edge_executions';
const MAX_CACHED_EXECS = 25;
const MAX_VERSIONS_PER_WF = 12;

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors gracefully
  }
}

export function saveWorkflowLocal(wf: WorkflowDto): void {
  const list = readJson<WorkflowDto[]>(WF_KEY, []).filter((w) => w.id !== wf.id);
  list.unshift(wf);
  writeJson(WF_KEY, list);
  const deleted = readJson<string[]>(WF_DELETED_KEY, []).filter((id) => id !== wf.id);
  writeJson(WF_DELETED_KEY, deleted);

  // Record version history snapshot
  const allVersions = readJson<Record<string, WorkflowVersionSnapshot[]>>(WF_VERSIONS_KEY, {});
  const history = allVersions[wf.id] || [];
  history.unshift({
    version: wf.version || history.length + 1,
    savedAt: wf.updatedAt || new Date().toISOString(),
    name: wf.name,
    description: wf.description,
    steps: wf.steps || [],
    defaultInput: wf.defaultInput || {},
  });
  allVersions[wf.id] = history.slice(0, MAX_VERSIONS_PER_WF);
  writeJson(WF_VERSIONS_KEY, allVersions);
}

export function getWorkflowVersions(workflowId: string): WorkflowVersionSnapshot[] {
  const all = readJson<Record<string, WorkflowVersionSnapshot[]>>(WF_VERSIONS_KEY, {});
  return all[workflowId] || [];
}

const DEFAULT_PROMPTS: SavedPrompt[] = [
  {
    id: 'prompt-repo-audit',
    title: 'Deep Engineering Audit',
    category: 'Engineering',
    content: 'Analyze {{input.repo_url}} using only the retrieved source files. Examine architecture, core data structures, parsing/evaluation, error handling, maintainability, testing gaps, and concrete improvement opportunities. Cite actual filenames and methods.',
    updatedAt: '2026-12-24T00:00:00Z',
  },
  {
    id: 'prompt-security-review',
    title: 'Security & SSRF Checklist',
    category: 'Security',
    content: 'Review the retrieved code for injection risks, SSRF, auth/RBAC gaps, secret leakage, unsafe deserialization, and prompt-injection surfaces. Classify findings by severity (Critical / High / Medium / Low) with exact file references.',
    updatedAt: '2026-12-24T00:00:00Z',
  },
  {
    id: 'prompt-release-notes',
    title: 'Concise Changelog Summary',
    category: 'Documentation',
    content: 'Write concise Markdown release notes summarizing the diff between versions: Added, Fixed, Changed, Breaking Changes, and Operational Notes.',
    updatedAt: '2026-12-24T00:00:00Z',
  },
];

export function listSavedPrompts(): SavedPrompt[] {
  const stored = readJson<SavedPrompt[] | null>(PROMPTS_KEY, null);
  return stored ?? DEFAULT_PROMPTS;
}

export function savePrompts(prompts: SavedPrompt[]): void {
  writeJson(PROMPTS_KEY, prompts);
}

export function deleteWorkflowLocal(id: string): void {
  writeJson(WF_KEY, readJson<WorkflowDto[]>(WF_KEY, []).filter((w) => w.id !== id));
  const deleted = new Set(readJson<string[]>(WF_DELETED_KEY, []));
  deleted.add(id);
  writeJson(WF_DELETED_KEY, Array.from(deleted));
}

export function mergeWorkflows(remote: WorkflowDto[]): WorkflowDto[] {
  const deleted = new Set(readJson<string[]>(WF_DELETED_KEY, []));
  const local = readJson<WorkflowDto[]>(WF_KEY, []);
  const byId = new Map<string, WorkflowDto>();
  for (const wf of remote) {
    if (!deleted.has(wf.id)) byId.set(wf.id, wf);
  }
  for (const wf of local) {
    if (!deleted.has(wf.id)) byId.set(wf.id, wf);
  }
  return Array.from(byId.values()).sort(
    (a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime()
  );
}

export function getWorkflowLocal(id: string): WorkflowDto | undefined {
  return readJson<WorkflowDto[]>(WF_KEY, []).find((w) => w.id === id);
}

export function saveAgentLocal(agent: AgentDto): void {
  const list = readJson<AgentDto[]>(AGENT_KEY, []).filter((a) => a.id !== agent.id);
  list.unshift(agent);
  writeJson(AGENT_KEY, list);
  writeJson(AGENT_DELETED_KEY, readJson<string[]>(AGENT_DELETED_KEY, []).filter((id) => id !== agent.id));
}

export function deleteAgentLocal(id: string): void {
  writeJson(AGENT_KEY, readJson<AgentDto[]>(AGENT_KEY, []).filter((a) => a.id !== id));
  const deleted = new Set(readJson<string[]>(AGENT_DELETED_KEY, []));
  deleted.add(id);
  writeJson(AGENT_DELETED_KEY, Array.from(deleted));
}

export function mergeAgents(remote: AgentDto[]): AgentDto[] {
  const deleted = new Set(readJson<string[]>(AGENT_DELETED_KEY, []));
  const local = readJson<AgentDto[]>(AGENT_KEY, []);
  const byId = new Map<string, AgentDto>();
  for (const a of remote) {
    if (!deleted.has(a.id)) byId.set(a.id, a);
  }
  for (const a of local) {
    if (!deleted.has(a.id)) byId.set(a.id, a);
  }
  return Array.from(byId.values());
}

export function getAllAgentsLocal(): AgentDto[] {
  return readJson<AgentDto[]>(AGENT_KEY, []);
}

export function saveExecutionDetailLocal(detail: ExecutionDetail): void {
  if (!detail?.execution?.id) return;
  const list = readJson<ExecutionDetail[]>(EXEC_KEY, []).filter((d) => d.execution.id !== detail.execution.id);
  list.unshift(detail);
  writeJson(EXEC_KEY, list.slice(0, MAX_CACHED_EXECS));
}

export function getExecutionDetailLocal(id: string): ExecutionDetail | undefined {
  return readJson<ExecutionDetail[]>(EXEC_KEY, []).find((d) => d.execution.id === id);
}

export function mergeExecutions(remote: WorkflowExecution[]): WorkflowExecution[] {
  const local = readJson<ExecutionDetail[]>(EXEC_KEY, []).map((d) => d.execution);
  const byId = new Map<string, WorkflowExecution>();
  for (const e of local) byId.set(e.id, e);
  for (const e of remote) {
    const existing = byId.get(e.id);
    // Prefer newer / finished state
    if (!existing || !existing.finishedAt || e.finishedAt) {
      byId.set(e.id, e);
    }
  }
  return Array.from(byId.values()).sort(
    (a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()
  );
}
