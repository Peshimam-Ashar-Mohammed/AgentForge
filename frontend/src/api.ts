import { buildByokHeaders, type ByokConfig } from './byok';
import {
  deleteAgentLocal,
  deleteWorkflowLocal,
  getAllAgentsLocal,
  getExecutionDetailLocal,
  getWorkflowLocal,
  mergeAgents,
  mergeExecutions,
  mergeWorkflows,
  saveAgentLocal,
  saveExecutionDetailLocal,
  saveWorkflowLocal,
} from './edgeStore';
import type {
  AgentDto,
  ApprovalRequest,
  AuditLogEntry,
  AuthUser,
  ExecutionDetail,
  HealthPayload,
  OverviewData,
  SettingsData,
  ToolDefinition,
  ToolResult,
  WorkflowDto,
  WorkflowExecution,
  WorkflowTemplate,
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
  health: () => request<HealthPayload>('/health'),
  listTemplates: () => request<WorkflowTemplate[]>('/templates').catch(() => [] as WorkflowTemplate[]),
  validateWorkflow: (payload: Partial<WorkflowDto>) =>
    request<{ valid: boolean; errors: string[] }>('/workflows/validate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  runCustomTask: async (payload: {
    prompt: string;
    context?: string;
    title?: string;
    agentId?: string;
    allowedTools?: string[];
    maxSteps?: number;
  }) => {
    const res = await request<WorkflowExecution & { _detail?: ExecutionDetail }>('/tasks/run', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (res._detail) {
      saveExecutionDetailLocal(res._detail);
    }
    const { _detail, ...exec } = res;
    return { execution: exec, detail: _detail || null };
  },

  listWorkflows: async () => mergeWorkflows(await request<WorkflowDto[]>('/workflows')),
  createWorkflow: async (payload: Partial<WorkflowDto>) => {
    const created = await request<WorkflowDto>('/workflows', { method: 'POST', body: JSON.stringify(payload) });
    saveWorkflowLocal(created);
    return created;
  },
  updateWorkflow: async (id: string, payload: Partial<WorkflowDto>) => {
    const updated = await request<WorkflowDto>(`/workflows/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
    saveWorkflowLocal(updated);
    return updated;
  },
  duplicateWorkflow: async (id: string) => {
    const localWf = getWorkflowLocal(id);
    const copy = await request<WorkflowDto>(`/workflows/${id}/duplicate`, {
      method: 'POST',
      body: JSON.stringify(localWf ? { workflow: localWf } : {}),
    });
    saveWorkflowLocal(copy);
    return copy;
  },
  deleteWorkflow: async (id: string) => {
    const res = await request<{ deleted: boolean }>(`/workflows/${id}`, { method: 'DELETE' });
    deleteWorkflowLocal(id);
    return res;
  },
  runWorkflow: async (
    id: string,
    input?: Record<string, unknown>,
    async = false,
    workflowOverride?: WorkflowDto,
    singleStepId?: string
  ) => {
    const workflow = workflowOverride || getWorkflowLocal(id);
    const agents = getAllAgentsLocal();
    const res = await request<WorkflowExecution & { _detail?: ExecutionDetail }>(`/workflows/${id}/run`, {
      method: 'POST',
      body: JSON.stringify({ input, async, workflow, agents, singleStepId }),
    });
    if (res._detail) {
      saveExecutionDetailLocal(res._detail);
    }
    const { _detail, ...exec } = res;
    return exec;
  },

  listAgents: async () => mergeAgents(await request<AgentDto[]>('/agents')),
  createAgent: async (payload: Partial<AgentDto>) => {
    const created = await request<AgentDto>('/agents', { method: 'POST', body: JSON.stringify(payload) });
    saveAgentLocal(created);
    return created;
  },
  updateAgent: async (id: string, payload: Partial<AgentDto>) => {
    const updated = await request<AgentDto>(`/agents/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
    saveAgentLocal(updated);
    return updated;
  },
  deleteAgent: async (id: string) => {
    const res = await request<{ deleted: boolean }>(`/agents/${id}`, { method: 'DELETE' });
    deleteAgentLocal(id);
    return res;
  },

  listTools: () => request<ToolDefinition[]>('/tools'),
  executeTool: (name: string, args: Record<string, unknown>) =>
    request<ToolResult>(`/tools/${name}/execute`, { method: 'POST', body: JSON.stringify(args) }),

  listExecutions: async (status?: string) => {
    const remote = await request<WorkflowExecution[]>(
      status ? `/executions?status=${encodeURIComponent(status)}` : '/executions'
    );
    const merged = mergeExecutions(remote);
    return status ? merged.filter((e) => e.status === status.toUpperCase()) : merged;
  },
  getExecution: async (id: string) => {
    try {
      const detail = await request<ExecutionDetail>(`/executions/${id}`);
      saveExecutionDetailLocal(detail);
      return detail;
    } catch (err) {
      const local = getExecutionDetailLocal(id);
      if (local) return local;
      throw err;
    }
  },
  cancelExecution: (id: string) =>
    request<WorkflowExecution>(`/executions/${id}/cancel`, { method: 'POST' }),
  rerunExecution: async (id: string) => {
    const cached = getExecutionDetailLocal(id);
    const workflow = cached ? getWorkflowLocal(cached.execution.workflowId) : undefined;
    const input = cached?.input && typeof cached.input === 'object' ? (cached.input as Record<string, unknown>) : undefined;
    const res = await request<WorkflowExecution & { _detail?: ExecutionDetail }>(`/executions/${id}/rerun`, {
      method: 'POST',
      body: JSON.stringify({ workflow, input, agents: getAllAgentsLocal() }),
    });
    if (res._detail) {
      saveExecutionDetailLocal(res._detail);
    }
    const { _detail, ...exec } = res;
    return exec;
  },

  listApprovals: (status?: string) =>
    request<ApprovalRequest[]>(status ? `/approvals?status=${encodeURIComponent(status)}` : '/approvals'),
  decideApproval: async (id: string, approved: boolean, note?: string, detailSnapshot?: ExecutionDetail) => {
    const workflow = detailSnapshot ? getWorkflowLocal(detailSnapshot.execution.workflowId) : undefined;
    const res = await request<{ approval: ApprovalRequest; execution: WorkflowExecution; _detail?: ExecutionDetail }>(
      `/approvals/${id}/decide`,
      {
        method: 'POST',
        body: JSON.stringify({ approved, note: note || '', detail: detailSnapshot, workflow, agents: getAllAgentsLocal() }),
      }
    );
    if (res._detail) {
      saveExecutionDetailLocal(res._detail);
    }
    return { approval: res.approval, execution: res.execution };
  },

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
