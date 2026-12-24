import React from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bot,
  GitBranch,
  Play,
  Wrench,
  Clock,
  Cpu,
} from 'lucide-react';
import type { NavSection, OverviewData } from '../types';
import { StatusBadge } from '../components/StatusBadge';

export const OverviewPage: React.FC<{
  data: OverviewData | null;
  loading: boolean;
  onNavigate: (tab: NavSection, executionId?: string) => void;
  onRunDemo: () => void;
  runningDemo: boolean;
}> = ({ data, loading, onNavigate, onRunDemo, runningDemo }) => {
  if (loading && !data) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="panel h-24 animate-pulse bg-zinc-100 dark:bg-zinc-900" />
          ))}
        </div>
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

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">Overview</h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            Runtime telemetry from PostgreSQL-compatible storage &middot; LLM provider:{' '}
            <span className="font-mono text-zinc-700 dark:text-zinc-300">
              {data.activeLlmProvider} ({data.activeLlmModel})
            </span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => onNavigate('workflows')} className="btn-secondary">
            Manage Workflows
          </button>
          <button onClick={onRunDemo} disabled={runningDemo || !data.demoWorkflowId} className="btn-primary">
            <Play className="h-3.5 w-3.5" />
            {runningDemo ? 'Running Demo...' : 'Run GitHub Demo'}
          </button>
        </div>
      </div>

      {(data.mockMode || data.activeLlmProvider.startsWith('mock')) && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-200">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
            <span>
              <strong>Mock LLM Mode:</strong> No real LLM API key (<code className="font-mono">LLM_API_KEY</code>) is configured. GitHub &amp; utility tools run live, but AI reasoning steps return explicit <code className="font-mono">MOCK RUN</code> placeholders until a real provider secret is set.
            </span>
          </div>
          <button onClick={() => onNavigate('settings')} className="text-xs font-medium text-amber-700 dark:text-amber-300 hover:underline shrink-0">
            Add API Key in Settings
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
            <div className="mt-2 text-2xl font-semibold tracking-tight font-mono text-zinc-900 dark:text-zinc-100">
              {s.value}
            </div>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <div className="panel p-4 flex items-center justify-between">
          <div>
            <div className="text-xs text-zinc-500">Success / Failure Rate</div>
            <div className="mt-1 font-mono text-sm font-semibold">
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
            <div className="mt-1 font-mono text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {data.avgDurationMs} ms
            </div>
          </div>
          <Clock className="h-4 w-4 text-zinc-400" />
        </div>
        <div className="panel p-4 flex items-center justify-between">
          <div>
            <div className="text-xs text-zinc-500">Total Tokens Tracked</div>
            <div className="mt-1 font-mono text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {data.totalTokensUsed.toLocaleString()}
            </div>
          </div>
          <Cpu className="h-4 w-4 text-zinc-400" />
        </div>
      </div>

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
            No executions recorded yet. Click &ldquo;Run GitHub Demo&rdquo; above to execute the end-to-end research workflow.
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
                    <td className="px-4 py-2.5 font-mono text-right text-zinc-600 dark:text-zinc-300">{exec.totalTokens}</td>
                    <td className="px-4 py-2.5 font-mono text-right text-zinc-600 dark:text-zinc-300">{exec.totalDurationMs} ms</td>
                    <td className="px-4 py-2.5 font-mono text-right text-zinc-500">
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
