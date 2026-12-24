import React, { useMemo } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bot,
  Clock,
  Cpu,
  GitBranch,
  Play,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import type { HealthPayload, NavSection, OverviewData, WorkflowExecution } from '../types';
import { StatusBadge } from '../components/StatusBadge';

export const OverviewPage: React.FC<{
  data: OverviewData | null;
  executions?: WorkflowExecution[];
  health?: HealthPayload | null;
  loading: boolean;
  onNavigate: (tab: NavSection, executionId?: string) => void;
  onRunDemo: () => void;
  runningDemo: boolean;
}> = ({ data, executions = [], health, loading, onNavigate, onRunDemo, runningDemo }) => {
  const analytics = useMemo(() => {
    const providerCounts = new Map<string, { count: number; tokens: number }>();
    const wfCounts = new Map<string, { name: string; count: number; lastStatus: string }>();
    for (const ex of executions) {
      const pKey = ex.llmProvider || 'unknown';
      const prevP = providerCounts.get(pKey) || { count: 0, tokens: 0 };
      providerCounts.set(pKey, { count: prevP.count + 1, tokens: prevP.tokens + (ex.totalTokens || 0) });

      const prevW = wfCounts.get(ex.workflowId);
      wfCounts.set(ex.workflowId, {
        name: ex.workflowName,
        count: (prevW?.count || 0) + 1,
        lastStatus: prevW?.lastStatus || ex.status,
      });
    }
    return {
      providers: Array.from(providerCounts.entries()).sort((a, b) => b[1].count - a[1].count),
      topWorkflows: Array.from(wfCounts.values()).sort((a, b) => b.count - a.count).slice(0, 5),
    };
  }, [executions]);

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="panel h-24 animate-pulse bg-zinc-100 dark:bg-zinc-900" />
          ))}
        </div>
        <div className="panel h-48 animate-pulse bg-zinc-100 dark:bg-zinc-900" />
      </div>
    );
  }

  if (!data) return null;

  const stats = [
    { label: 'Workflows', value: data.workflowCount, icon: GitBranch, nav: 'workflows' as NavSection },
    { label: 'Configured Agents', value: data.agentCount, icon: Bot, nav: 'agents' as NavSection },
    { label: 'Registered Tools', value: data.toolCount, icon: Wrench, nav: 'tools' as NavSection },
    { label: 'Total Executions', value: data.executionCount, icon: Activity, nav: 'executions' as NavSection },
  ];

  const persistenceLabel = health?.backendProxied
    ? 'PostgreSQL backend'
    : 'Edge isolate + browser storage';

  const statusPill = (label: string, state: string, tone: 'ok' | 'warn' | 'err' | 'muted') => {
    const cls =
      tone === 'ok'
        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
        : tone === 'warn'
          ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
          : tone === 'err'
            ? 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
            : 'border-zinc-300 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-800/70 text-zinc-600 dark:text-zinc-400';
    return (
      <span key={label} className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[10px] font-mono ${cls}`}>
        <span className="uppercase opacity-70">{label}:</span>
        <span className="font-medium">{state}</span>
      </span>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">Overview</h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            {persistenceLabel} &middot; LLM provider:{' '}
            <span className="font-mono text-zinc-700 dark:text-zinc-300">
              {data.activeLlmProvider} ({data.activeLlmModel})
            </span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => onNavigate('tasks')} className="btn-secondary">
            Task Studio
          </button>
          <button onClick={() => onNavigate('workflows')} className="btn-secondary">
            Workflows
          </button>
          <button onClick={onRunDemo} disabled={runningDemo || !data.demoWorkflowId} className="btn-primary">
            <Play className="h-3.5 w-3.5" />
            {runningDemo ? 'Running Demo...' : 'Run GitHub Demo'}
          </button>
        </div>
      </div>

      {/* Live Subsystem Status Strip */}
      {health?.checks && (
        <div className="panel px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[11px] font-medium text-zinc-500">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
            <span>System Readiness</span>
            <span className="font-mono text-[10px] text-zinc-400">v{health.version}</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {statusPill('app', health.checks.app.status, 'ok')}
            {statusPill(
              'llm',
              health.checks.llm.status,
              health.checks.llm.status === 'ready' ? 'ok' : health.checks.llm.status === 'misconfigured' ? 'err' : 'warn'
            )}
            {statusPill('github', health.checks.github.status, health.checks.github.status === 'authenticated' ? 'ok' : 'muted')}
            {statusPill('storage', health.checks.persistence.status, health.checks.persistence.status === 'external_postgres' ? 'ok' : 'muted')}
          </div>
        </div>
      )}

      {(data.mockMode || data.activeLlmProvider.startsWith('mock')) && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-200">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
            <span>
              <strong>Mock LLM Mode:</strong> No real LLM API key (<code className="font-mono">LLM_API_KEY</code>) is active. GitHub &amp; utility tools run live, while AI reasoning steps return explicit <code className="font-mono">MOCK RUN</code> placeholders until a real provider key is configured.
            </span>
          </div>
          <button onClick={() => onNavigate('settings')} className="text-xs font-medium text-amber-700 dark:text-amber-300 hover:underline shrink-0">
            Configure in Settings
          </button>
        </div>
      )}

      {data.pendingApprovals > 0 && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-amber-800 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" />
            <span>
              <strong>{data.pendingApprovals}</strong> workflow execution{data.pendingApprovals > 1 ? 's are' : ' is'} paused awaiting human approval.
            </span>
          </div>
          <button
            onClick={() => onNavigate('executions')}
            className="text-xs font-medium text-amber-700 dark:text-amber-300 hover:underline flex items-center gap-1"
          >
            Review queue <ArrowRight className="h-3 w-3" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {stats.map((s) => (
          <button
            key={s.label}
            onClick={() => onNavigate(s.nav)}
            className="panel p-4 text-left hover:border-zinc-400 dark:hover:border-zinc-700 transition-colors"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-500">{s.label}</span>
              <s.icon className="h-4 w-4 text-zinc-400" />
            </div>
            <div className="mt-2 text-2xl font-semibold tracking-tight font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
              {s.value}
            </div>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <div className="panel p-4 flex items-center justify-between">
          <div>
            <div className="text-xs text-zinc-500">Success / Failure Rate</div>
            <div className="mt-1 font-mono tabular-nums text-sm font-semibold">
              <span className="text-emerald-600 dark:text-emerald-400">
                {data.executionCount > 0 ? Math.round((data.completedExecutions / data.executionCount) * 100) : 0}%
              </span>
              <span className="text-zinc-400 mx-1.5">/</span>
              <span className="text-red-600 dark:text-red-400">
                {data.executionCount > 0 ? Math.round((data.failedExecutions / data.executionCount) * 100) : 0}%
              </span>
            </div>
            <div className="text-[10px] font-mono text-zinc-500 mt-0.5">
              {data.completedExecutions} ok &middot; {data.failedExecutions} failed
            </div>
          </div>
          <Activity className="h-4 w-4 text-zinc-400" />
        </div>
        <div className="panel p-4 flex items-center justify-between">
          <div>
            <div className="text-xs text-zinc-500">Avg. Execution Duration</div>
            <div className="mt-1 font-mono tabular-nums text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {data.avgDurationMs} ms
            </div>
          </div>
          <Clock className="h-4 w-4 text-zinc-400" />
        </div>
        <div className="panel p-4 flex items-center justify-between">
          <div>
            <div className="text-xs text-zinc-500">Total Tokens Tracked</div>
            <div className="mt-1 font-mono tabular-nums text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {data.totalTokensUsed.toLocaleString()}
            </div>
          </div>
          <Cpu className="h-4 w-4 text-zinc-400" />
        </div>
      </div>

      {/* Real Derived Analytics (only shown when executions exist) */}
      {executions.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="panel p-4 space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Provider Usage</h3>
            <div className="space-y-2">
              {analytics.providers.map(([prov, info]) => {
                const pct = Math.round((info.count / executions.length) * 100);
                return (
                  <div key={prov} className="space-y-1">
                    <div className="flex items-center justify-between text-xs font-mono">
                      <span className="text-zinc-800 dark:text-zinc-200">{prov}</span>
                      <span className="text-zinc-500">{info.count} runs &middot; {info.tokens.toLocaleString()} tok</span>
                    </div>
                    <div className="h-1.5 rounded bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                      <div className="h-full bg-blue-600 rounded" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="panel p-4 space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Most Used Workflows</h3>
            <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {analytics.topWorkflows.map((w) => (
                <div key={w.name} className="py-1.5 flex items-center justify-between gap-2 text-xs">
                  <span className="truncate font-medium text-zinc-800 dark:text-zinc-200">{w.name}</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <StatusBadge status={w.lastStatus} />
                    <span className="font-mono text-zinc-500">{w.count}x</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <div className="panel overflow-hidden">
        <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Recent Executions</h3>
          <button
            onClick={() => onNavigate('executions')}
            className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
          >
            View all
          </button>
        </div>
        {data.recentExecutions.length === 0 ? (
          <div className="p-8 text-center text-xs text-zinc-500">
            No executions recorded yet. Click &ldquo;Run GitHub Demo&rdquo; above to execute the repository audit workflow.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-zinc-50 dark:bg-zinc-900/80 border-b border-zinc-200 dark:border-zinc-800 text-zinc-500">
                <tr>
                  <th className="text-left font-medium px-4 py-2">Workflow</th>
                  <th className="text-left font-medium px-4 py-2">Status</th>
                  <th className="text-left font-medium px-4 py-2">Provider</th>
                  <th className="text-right font-medium px-4 py-2">Tokens</th>
                  <th className="text-right font-medium px-4 py-2">Duration</th>
                  <th className="text-right font-medium px-4 py-2">Started</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                {data.recentExecutions.map((exec) => (
                  <tr
                    key={exec.id}
                    onClick={() => onNavigate('executions', exec.id)}
                    className="cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-800/50 transition-colors"
                  >
                    <td className="px-4 py-2.5 font-medium text-zinc-900 dark:text-zinc-100">{exec.workflowName}</td>
                    <td className="px-4 py-2.5"><StatusBadge status={exec.status} /></td>
                    <td className="px-4 py-2.5 font-mono text-zinc-500">{exec.llmProvider || '-'}</td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-right text-zinc-600 dark:text-zinc-300">{exec.totalTokens}</td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-right text-zinc-600 dark:text-zinc-300">{exec.totalDurationMs} ms</td>
                    <td className="px-4 py-2.5 font-mono text-right text-zinc-500 whitespace-nowrap">
                      {new Date(exec.startedAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
