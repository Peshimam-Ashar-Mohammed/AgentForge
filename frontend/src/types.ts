export type NavSection = 'overview' | 'tasks' | 'workflows' | 'agents' | 'tools' | 'executions' | 'settings';

export type StepType = 'TOOL_CALL' | 'AGENT_TASK' | 'LLM_PROMPT' | 'HUMAN_APPROVAL' | 'REPORT_GENERATOR' | 'CONDITION';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  role: string;
}

export interface WorkflowStepDef {
  id: string;
  name: string;
  type: StepType;
  toolName?: string | null;
  agentId?: string | null;
  prompt?: string | null;
  config?: Record<string, unknown>;
  maxRetries: number;
  requireApproval: boolean;
  description?: string | null;
  condition?: string | null;
  nextStepOnTrue?: string | null;
  nextStepOnFalse?: string | null;
}

export interface WorkflowDto {
  id: string;
  name: string;
  description?: string;
  triggerType: 'MANUAL' | 'WEBHOOK' | 'SCHEDULE';
  triggerConfig: Record<string, unknown>;
  steps: WorkflowStepDef[];
  defaultInput: Record<string, unknown>;
  status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
  version: number;
  demo: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface AgentDto {
  id: string;
  name: string;
  description?: string;
  systemPrompt: string;
  modelName: string;
  maxSteps: number;
  maxDurationSeconds: number;
  maxRetries: number;
  tokenBudget: number;
  allowedTools: string[];
  active: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ToolInputField {
  name: string;
  type: string;
  description: string;
  required: boolean;
  defaultValue?: unknown;
}

export interface ToolDefinition {
  name: string;
  description: string;
  category: string;
  sensitive: boolean;
  permission?: string;
  timeoutMs?: number;
  inputSchema: ToolInputField[];
  safetyNote: string;
}

export interface ToolResult {
  toolName: string;
  success: boolean;
  output: Record<string, unknown>;
  error?: string | null;
  durationMs: number;
}

export interface WorkflowExecution {
  id: string;
  workflowId: string;
  workflowName: string;
  status: 'PENDING' | 'RUNNING' | 'AWAITING_APPROVAL' | 'COMPLETED' | 'COMPLETED_MOCK' | 'FAILED' | 'CANCELLED';
  currentStepIndex: number;
  currentStepId?: string | null;
  inputJson?: string | null;
  outputJson?: string | null;
  reportJson?: string | null;
  errorMessage?: string | null;
  totalTokens: number;
  totalDurationMs: number;
  cancelRequested: boolean;
  triggeredBy: string;
  llmProvider?: string | null;
  llmModel?: string | null;
  mockExecution?: boolean;
  startedAt: string;
  finishedAt?: string | null;
}

export interface ExecutionStep {
  id: string;
  executionId: string;
  stepId: string;
  stepName: string;
  stepType: StepType;
  stepOrder: number;
  status: string;
  inputJson?: string | null;
  outputJson?: string | null;
  errorMessage?: string | null;
  attemptCount: number;
  maxRetries: number;
  durationMs: number;
  tokensUsed: number;
  startedAt?: string | null;
  finishedAt?: string | null;
}

export interface ToolCallRecord {
  id: string;
  executionId: string;
  stepId: string;
  toolName: string;
  argumentsJson?: string | null;
  resultJson?: string | null;
  status: 'SUCCESS' | 'ERROR';
  errorMessage?: string | null;
  durationMs: number;
  iteration: number;
  createdAt: string;
}

export interface ApprovalRequest {
  id: string;
  executionId: string;
  stepId: string;
  stepName: string;
  actionSummary: string;
  payloadJson?: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  requestedBy: string;
  decidedBy?: string | null;
  decisionNote?: string | null;
  requestedAt: string;
  decidedAt?: string | null;
}

export interface ExecutionDetail {
  execution: WorkflowExecution;
  input: unknown;
  output: unknown;
  report: Record<string, unknown> | null;
  steps: ExecutionStep[];
  toolCalls: ToolCallRecord[];
  approvals: ApprovalRequest[];
}

export interface OverviewData {
  workflowCount: number;
  agentCount: number;
  toolCount: number;
  executionCount: number;
  completedExecutions: number;
  failedExecutions: number;
  runningExecutions: number;
  pendingApprovals: number;
  totalTokensUsed: number;
  avgDurationMs: number;
  activeLlmProvider: string;
  activeLlmModel: string;
  mockMode?: boolean;
  llmError?: string | null;
  demoWorkflowId: string | null;
  recentExecutions: WorkflowExecution[];
}

export interface AuditLogEntry {
  id: string;
  actor: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  detailsJson?: string;
  createdAt: string;
}

export interface WorkflowTemplate {
  id: string;
  category: string;
  name: string;
  description: string;
  defaultInput: Record<string, unknown>;
  steps: WorkflowStepDef[];
}

export interface WorkflowVersionSnapshot {
  version: number;
  savedAt: string;
  name: string;
  description?: string;
  steps: WorkflowStepDef[];
  defaultInput: Record<string, unknown>;
}

export interface PromptVersionEntry {
  version: number;
  content: string;
  savedAt: string;
}

export interface SavedPrompt {
  id: string;
  title: string;
  category: string;
  content: string;
  version?: number;
  history?: PromptVersionEntry[];
  updatedAt: string;
}

export interface HealthCheckEntry {
  status: string;
  detail: string;
  provider?: string;
  model?: string;
}

export interface HealthPayload {
  status: string;
  service: string;
  version: string;
  runtime: string;
  timestamp: string;
  requestId?: string;
  toolsRegistered: number;
  llmMode: string;
  llmProvider: string;
  githubAuthenticated: boolean;
  backendProxied: boolean;
  checks?: {
    app: HealthCheckEntry;
    llm: HealthCheckEntry;
    github: HealthCheckEntry;
    backend: HealthCheckEntry;
    persistence: HealthCheckEntry;
  };
}

export interface SettingsData {
  llm: {
    configuredMode: string;
    activeProvider: string;
    activeModel: string;
    apiKeyConfigured: boolean;
    mockMode?: boolean;
    error?: string | null;
    baseUrl: string;
    timeoutSeconds: number;
  };
  security: {
    allowedHttpDomains: string[];
    ssrfProtection: boolean;
    shellExecutionPermitted: boolean;
    arbitraryCodeExecutionPermitted: boolean;
    promptInjectionBoundary?: boolean;
    githubTokenConfigured: boolean;
    githubMockFallbackEnabled: boolean;
  };
  executionDefaults: {
    defaultMaxSteps: number;
    defaultMaxDurationSeconds: number;
    defaultTokenBudget: number;
  };
  health?: HealthPayload;
}
