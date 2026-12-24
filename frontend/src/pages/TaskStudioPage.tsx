import React, { useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bot,
  ChevronDown,
  ChevronRight,
  Globe,
  Play,
  Save,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { api } from '../api';
import type { AgentDto, ExecutionDetail, ToolDefinition, WorkflowDto } from '../types';
import { AiOutputViewer } from '../components/AiOutputViewer';
import { StatusBadge } from '../components/StatusBadge';
import { extractPrimaryReport } from '../utils/outputExtractor';

const EXAMPLE_TASKS: { label: string; category: string; prompt: string; context?: string }[] = [
  {
    label: 'Web Research Brief',
    category: 'Research',
    prompt: 'Research WebAssembly Component Model using web_research (Wikipedia and Hacker News). Summarize what problem it solves, key adoption milestones, trade-offs, and cite every URL returned.',
  },
  {
    label: 'Analyze CSV Metrics',
    category: 'Data',
    prompt: 'Inspect the attached CSV with csv_inspect, render a clean Markdown table using markdown_table, calculate error percentages with calculator, and identify the highest-risk service with recommended mitigations.',
    context: 'service,requests,errors,p99_ms\nauth,42000,12,84\npayments,18500,410,690\nsearch,95000,45,120\nnotifications,14000,9,55',
  },
  {
    label: 'Extract Entities',
    category: 'Data',
    prompt: 'Extract all unique emails, URLs, IPv4 addresses, and ISO dates from the log snippet using regex_extract, then organize them into a concise Markdown report.',
    context: '2026-12-20T14:22:10Z WARN timeout contacting https://status.example.org from 10.24.8.12 notify oncall@agentforge.dev\n2026-12-21T09:01:00Z INFO retry ok at https://api.github.com (fallback 192.168.1.5) cc sre@agentforge.dev',
  },
  {
    label: 'Cloud Cost & Unit Math',
    category: 'Compute',
    prompt: 'Use calculator and unit_convert to compute monthly storage cost for 4.5 TB converted to GB at $0.023/GB plus 12 million requests at $0.40/million, and show every step clearly.',
  },
  {
    label: 'Draft Technical RFC',
    category: 'Writing',
    prompt: 'Draft a crisp engineering RFC for adding webhook delivery retries with exponential backoff, idempotency keys, dead-letter queues, and observability metrics. Include Goals, Non-Goals, Design, Failure Modes, and Rollout Plan.',
  },
  {
    label: 'Audit Any GitHub Repo',
    category: 'GitHub',
    prompt: 'Inspect https://github.com/Peshimam-Ashar-Mohammed/Filza-Interpreter using github_diagnostic and read Main.java and Value.java. Summarize the architecture and suggest concrete improvements grounded in actual code.',
  },
];

export const TaskStudioPage: React.FC<{
  agents: AgentDto[];
  tools: ToolDefinition[];
  mockMode?: boolean;
  onOpenSettings: () => void;
  onOpenExecution: (id: string) => void;
  onSaveAsWorkflow: (payload: Partial<WorkflowDto>) => Promise<void>;
  onExecutionComplete: () => Promise<void>;
}> = ({
  agents,
  tools,
  mockMode,
  onOpenSettings,
  onOpenExecution,
  onSaveAsWorkflow,
  onExecutionComplete,
}) => {
  const defaultAgent = agents.find((a) => a.id === 'agent-general-autonomous') || agents[0];
  const [prompt, setPrompt] = useState('');
  const [context, setContext] = useState('');
  const [showContext, setShowContext] = useState(false);
  const [agentId, setAgentId] = useState(defaultAgent?.id || '');
  const [maxSteps, setMaxSteps] = useState(6);
  const [showToolPicker, setShowToolPicker] = useState(false);
  const [selectedTools, setSelectedTools] = useState<string[] | null>(null);
  const [running, setRunning] = useState(false);
  const [savingWf, setSavingWf] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ExecutionDetail | null>(null);
  const inFlightRef = useRef(false);

  const activeToolNames = selectedTools ?? tools.map((t) => t.name);
  const report = useMemo(() => (result ? extractPrimaryReport(result) : null), [result]);

  const toggleTool = (name: string) => {
    const base = new Set(activeToolNames);
    if (base.has(name)) base.delete(name);
    else base.add(name);
    setSelectedTools(Array.from(base));
  };

  const applyExample = (ex: (typeof EXAMPLE_TASKS)[number]) => {
    setPrompt(ex.prompt);
    if (ex.context) {
      setContext(ex.context);
      setShowContext(true);
    } else {
      setContext('');
    }
    setError(null);
  };

  const handleRun = async () => {
    if (!prompt.trim() || inFlightRef.current) return;
    inFlightRef.current = true;
    setRunning(true);
    setError(null);
    try {
      const { detail } = await api.runCustomTask({
        prompt: prompt.trim(),
        context: context.trim() || undefined,
        agentId: agentId || defaultAgent?.id,
        allowedTools: selectedTools && selectedTools.length > 0 ? selectedTools : undefined,
        maxSteps,
      });
      setResult(detail);
      await onExecutionComplete();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Task execution failed');
    } finally {
      inFlightRef.current = false;
      setRunning(false);
    }
  };

  const handleSaveWorkflow = async () => {
    if (!prompt.trim() || savingWf) return;
    setSavingWf(true);
    setError(null);
    try {
      await onSaveAsWorkflow({
        name: prompt.trim().replace(/\s+/g, ' ').slice(0, 56),
        description: prompt.trim().slice(0, 180),
        triggerType: 'MANUAL',
        status: 'ACTIVE',
        defaultInput: context.trim() ? { context: context.trim() } : {},
        triggerConfig: {},
        steps: [
          {
            id: 'custom_task',
            name: 'Autonomous Agent Task',
            type: 'AGENT_TASK',
            agentId: agentId || defaultAgent?.id || null,
            prompt: prompt.trim(),
            config: {},
            maxRetries: 1,
            requireApproval: false,
          },
        ],
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save workflow');
    } finally {
      setSavingWf(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      handleRun();
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-blue-500" /> AI Task Studio
          </h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            Describe any task in plain English — the agent autonomously chooses from {tools.length} safe tools (research, math, units, CSV/JSON, regex, diffs, GitHub, HTTP) to solve it.
          </p>
        </div>
        {mockMode && (
          <button
            onClick={onOpenSettings}
            className="text-xs font-medium px-2.5 py-1 rounded border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 shrink-0"
          >
            Mock mode — Add API Key in Settings
          </button>
        )}
      </div>

      {/* Quick-start examples spanning non-GitHub + GitHub tasks */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
        {EXAMPLE_TASKS.map((ex) => (
          <button
            key={ex.label}
            type="button"
            onClick={() => applyExample(ex)}
            className="panel p-3 text-left hover:border-blue-500/60 transition-colors"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">{ex.label}</span>
              <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-500">
                {ex.category}
              </span>
            </div>
            <p className="text-[11px] text-zinc-500 mt-1 line-clamp-2">{ex.prompt}</p>
          </button>
        ))}
      </div>

      {/* Task Composer */}
      <div className="panel p-4 space-y-3">
        <div>
          <label className="label">What should AgentForge do?</label>
          <textarea
            className="input-field min-h-[110px] text-sm leading-relaxed"
            placeholder="Example: Research PostgreSQL vs SQLite for edge SaaS, calculate monthly cost for 2M reads/day, extract URLs from my notes, write a product spec, or audit any GitHub repository..."
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={handleKeyDown}
          />
          <div className="flex items-center justify-between mt-1 text-[10px] text-zinc-500 font-mono">
            <span>Press Ctrl/Cmd + Enter to run</span>
            <span>{prompt.length.toLocaleString()} / 12,000 chars</span>
          </div>
        </div>

        {/* Optional Context Toggle */}
        <div>
          <button
            type="button"
            onClick={() => setShowContext((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
          >
            {showContext ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            Attach Context / Data (CSV, JSON, code, logs, notes)
            {context.trim() && <span className="font-mono text-[10px] text-blue-500">attached</span>}
          </button>
          {showContext && (
            <textarea
              className="input-field font-mono text-xs min-h-[96px] mt-2"
              placeholder="Paste raw CSV, JSON, logs, source code, or reference notes..."
              value={context}
              onChange={(e) => setContext(e.target.value)}
            />
          )}
        </div>

        {/* Controls Bar */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-2 border-t border-zinc-200 dark:border-zinc-800 items-end">
          <div className="md:col-span-5">
            <label className="label flex items-center gap-1"><Bot className="h-3 w-3" /> Agent Profile</label>
            <select
              className="input-field text-xs"
              value={agentId}
              onChange={(e) => setAgentId(e.target.value)}
            >
              {agents.map((a) => (
                <option key={a.id} value={a.id}>{a.name} ({a.allowedTools.length} tools)</option>
              ))}
            </select>
          </div>
          <div className="md:col-span-3">
            <label className="label">Max Tool Steps: <span className="font-mono">{maxSteps}</span></label>
            <input
              type="range"
              min={1}
              max={10}
              value={maxSteps}
              onChange={(e) => setMaxSteps(Number(e.target.value))}
              className="w-full accent-blue-600"
            />
          </div>
          <div className="md:col-span-4 flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowToolPicker((v) => !v)}
              className="btn-secondary text-xs"
            >
              <Wrench className="h-3.5 w-3.5" /> Tools ({activeToolNames.length})
            </button>
            <button
              type="button"
              onClick={handleSaveWorkflow}
              disabled={!prompt.trim() || savingWf}
              className="btn-secondary text-xs"
              title="Save as reusable workflow"
            >
              <Save className="h-3.5 w-3.5" /> {savingWf ? 'Saving...' : 'Save'}
            </button>
            <button
              type="button"
              onClick={handleRun}
              disabled={!prompt.trim() || running}
              className="btn-primary text-xs"
            >
              <Play className="h-3.5 w-3.5" /> {running ? 'Running...' : 'Run Task'}
            </button>
          </div>
        </div>

        {/* Collapsible Tool Allowlist Picker */}
        {showToolPicker && (
          <div className="border-t border-zinc-200 dark:border-zinc-800 pt-3 space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-zinc-500">Select which tools this run is permitted to invoke:</span>
              <div className="flex gap-2">
                <button type="button" onClick={() => setSelectedTools(null)} className="text-blue-600 dark:text-blue-400 hover:underline">All</button>
                <button
                  type="button"
                  onClick={() => setSelectedTools(tools.filter((t) => t.category !== 'github').map((t) => t.name))}
                  className="text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Non-GitHub
                </button>
                <button type="button" onClick={() => setSelectedTools([])} className="text-zinc-500 hover:underline">None (LLM only)</button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {tools.map((t) => {
                const enabled = activeToolNames.includes(t.name);
                return (
                  <button
                    key={t.name}
                    type="button"
                    onClick={() => toggleTool(t.name)}
                    className={`px-2 py-0.5 rounded border text-[11px] font-mono transition-colors ${
                      enabled
                        ? 'border-blue-500/60 bg-blue-500/10 text-blue-700 dark:text-blue-300'
                        : 'border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                    }`}
                  >
                    {t.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {error && (
          <div className="rounded border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300 font-mono">
            {error}
          </div>
        )}
      </div>

      {/* Live Task Output */}
      {result && (
        <div className="space-y-3">
          <div className="panel px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <StatusBadge status={result.execution.status} />
              <span className="font-mono text-zinc-500">
                {result.execution.llmProvider} ({result.execution.llmModel})
              </span>
              <span className="font-mono text-zinc-500">{result.execution.totalDurationMs} ms</span>
              <span className="font-mono text-zinc-500">{result.execution.totalTokens.toLocaleString()} tok</span>
              <span className="inline-flex items-center gap-1 font-mono text-zinc-500">
                <Globe className="h-3 w-3" /> {result.toolCalls.length} tool call{result.toolCalls.length === 1 ? '' : 's'}
              </span>
            </div>
            <button
              onClick={() => onOpenExecution(result.execution.id)}
              className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline font-medium"
            >
              <Activity className="h-3.5 w-3.5" /> Inspect full trace
            </button>
          </div>

          {result.toolCalls.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {result.toolCalls.map((tc) => (
                <span
                  key={tc.id}
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[11px] font-mono ${
                    tc.status === 'SUCCESS'
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-red-400/40 bg-red-500/10 text-red-700 dark:text-red-300'
                  }`}
                >
                  {tc.toolName} ({tc.durationMs}ms)
                </span>
              ))}
            </div>
          )}

          {report && (
            <AiOutputViewer
              report={report}
              status={result.execution.status}
              executionId={result.execution.id}
            />
          )}
        </div>
      )}
    </div>
  );
};
