import { buildByokHeaders, type ByokConfig } from './byok';
import type {
  AgentDto,
  ApprovalRequest,
  AuditLogEntry,
  AuthUser,
  ExecutionDetail,
  OverviewData,
  SettingsData,
  ToolDefinition,
  ToolResult,
  WorkflowDto,
  WorkflowExecution,
} from './types';

const TOKEN_KEY = 'agentforge_token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...buildByokHeaders(),
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`/api/v1${path}`, { ...options, headers });
  if (res.status === 401 || res.status === 403) {
    if (path !== '/auth/login' && path !== '/auth/register') {
      throw new Error('Unauthorized');
    }
  }
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const err = await res.json();
      if (err?.message) msg = err.message;
    } catch {
      // ignore json parse failure
    }
    throw new Error(msg);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export const api = {
  login: (email: string, password: string) =>
    request<{ token: string; user: AuthUser }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  register: (email: string, displayName: string, password: string) =>
    request<{ token: string; user: AuthUser }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, displayName, password }),
    }),
  me: () => request<AuthUser>('/auth/me'),

  overview: () => request<OverviewData>('/overview'),

  listWorkflows: () => request<WorkflowDto[]>('/workflows'),
  createWorkflow: (payload: Partial<WorkflowDto>) =>
    request<WorkflowDto>('/workflows', { method: 'POST', body: JSON.stringify(payload) }),
  updateWorkflow: (id: string, payload: Partial<WorkflowDto>) =>
    request<WorkflowDto>(`/workflows/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  duplicateWorkflow: (id: string) =>
    request<WorkflowDto>(`/workflows/${id}/duplicate`, { method: 'POST' }),
  deleteWorkflow: (id: string) =>
    request<{ deleted: boolean }>(`/workflows/${id}`, { method: 'DELETE' }),
  runWorkflow: (id: string, input?: Record<string, unknown>, async = false) =>
    request<WorkflowExecution>(`/workflows/${id}/run`, {
      method: 'POST',
      body: JSON.stringify({ input, async }),
    }),

  listAgents: () => request<AgentDto[]>('/agents'),
  createAgent: (payload: Partial<AgentDto>) =>
    request<AgentDto>('/agents', { method: 'POST', body: JSON.stringify(payload) }),
  updateAgent: (id: string, payload: Partial<AgentDto>) =>
    request<AgentDto>(`/agents/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteAgent: (id: string) =>
    request<{ deleted: boolean }>(`/agents/${id}`, { method: 'DELETE' }),

  listTools: () => request<ToolDefinition[]>('/tools'),
  executeTool: (name: string, args: Record<string, unknown>) =>
    request<ToolResult>(`/tools/${name}/execute`, { method: 'POST', body: JSON.stringify(args) }),

  listExecutions: (status?: string) =>
    request<WorkflowExecution[]>(status ? `/executions?status=${encodeURIComponent(status)}` : '/executions'),
  getExecution: (id: string) => request<ExecutionDetail>(`/executions/${id}`),
  cancelExecution: (id: string) =>
    request<WorkflowExecution>(`/executions/${id}/cancel`, { method: 'POST' }),
  rerunExecution: (id: string) =>
    request<WorkflowExecution>(`/executions/${id}/rerun`, { method: 'POST' }),

  listApprovals: (status?: string) =>
    request<ApprovalRequest[]>(status ? `/approvals?status=${encodeURIComponent(status)}` : '/approvals'),
  decideApproval: (id: string, approved: boolean, note?: string) =>
    request<{ approval: ApprovalRequest; execution: WorkflowExecution }>(`/approvals/${id}/decide`, {
      method: 'POST',
      body: JSON.stringify({ approved, note: note || '' }),
    }),

  getSettings: () => request<SettingsData>('/settings'),
  getAuditLogs: () => request<AuditLogEntry[]>('/settings/audit-logs'),
  testLlmConnection: (override?: ByokConfig) =>
    request<{ ok: boolean; provider?: string; model?: string; latencyMs?: number; reply?: string; error?: string }>(
      '/settings/test-llm',
      {
        method: 'POST',
        headers: override ? buildByokHeaders(override) : undefined,
      }
    ),
};
