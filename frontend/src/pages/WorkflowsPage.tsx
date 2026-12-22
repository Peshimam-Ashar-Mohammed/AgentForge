import React, { useState } from 'react';
import { Copy, Edit3, GitBranch, Play, Plus, Search, Trash2 } from 'lucide-react';
import type { AgentDto, ToolDefinition, WorkflowDto } from '../types';
import { StatusBadge } from '../components/StatusBadge';
import { EmptyState } from '../components/EmptyState';
import { WorkflowBuilder } from '../components/WorkflowBuilder';

export const WorkflowsPage: React.FC<{
  workflows: WorkflowDto[];
  tools: ToolDefinition[];
  agents: AgentDto[];
  onCreate: (payload: Partial<WorkflowDto>) => Promise<WorkflowDto>;
  onUpdate: (id: string, payload: Partial<WorkflowDto>) => Promise<WorkflowDto>;
  onDuplicate: (id: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onRun: (id: string, input: Record<string, unknown>) => Promise<void>;
}> = ({ workflows, tools, agents, onCreate, onUpdate, onDuplicate, onDelete, onRun }) => {
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<WorkflowDto | 'new' | null>(null);
  const [runningId, setRunningId] = useState<string | null>(null);

  if (editing) {
    return (
      <WorkflowBuilder
        workflow={editing === 'new' ? null : editing}
        tools={tools}
        agents={agents}
        onSave={async (payload, existingId) => {
          const saved = existingId ? await onUpdate(existingId, payload) : await onCreate(payload);
          return saved;
        }}
        onRun={async (id, input) => {
          await onRun(id, input);
        }}
        onClose={() => setEditing(null)}
      />
    );
  }

  const filtered = workflows.filter((w) =>
    `${w.name} ${w.description || ''}`.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">Workflows</h2>
          <p className="text-xs text-zinc-500 mt-0.5">Construct sequential pipelines, configure triggers, and execute runs.</p>
        </div>
        <button onClick={() => setEditing('new')} className="btn-primary">
          <Plus className="h-3.5 w-3.5" />
          New Workflow
        </button>
      </div>

      <div className="relative max-w-sm">
        <Search className="h-3.5 w-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 pl-9 pr-3 py-1.5 text-sm text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-500 focus:outline-none focus:ring-1 focus:ring-blue-500 focus:border-blue-500 transition-colors"
          placeholder="Search workflows..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={GitBranch}
          title="No workflows found"
          description="Create a workflow to orchestrate tools, bounded AI agents, LLM prompts, and human approval gates."
          action={
            <button onClick={() => setEditing('new')} className="btn-primary">
              <Plus className="h-3.5 w-3.5" /> Create Workflow
            </button>
          }
        />
      ) : (
        <div className="panel overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-zinc-50 dark:bg-zinc-900/80 border-b border-zinc-200 dark:border-zinc-800 text-zinc-500">
                <tr>
                  <th className="text-left font-medium px-4 py-2.5">Name</th>
                  <th className="text-left font-medium px-4 py-2.5">Status</th>
                  <th className="text-left font-medium px-4 py-2.5">Trigger</th>
                  <th className="text-right font-medium px-4 py-2.5">Steps</th>
                  <th className="text-right font-medium px-4 py-2.5">Ver</th>
                  <th className="text-right font-medium px-4 py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                {filtered.map((wf) => (
                  <tr key={wf.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/40 transition-colors">
                    <td className="px-4 py-3">
                      <button
                        onClick={() => setEditing(wf)}
                        className="text-left font-medium text-zinc-900 dark:text-zinc-100 hover:text-blue-600 dark:hover:text-blue-400"
                      >
                        {wf.name}
                        {wf.demo && (
                          <span className="ml-2 px-1.5 py-0.5 rounded bg-blue-500/10 border border-blue-500/20 text-[10px] font-mono text-blue-600 dark:text-blue-400">
                            DEMO
                          </span>
                        )}
                      </button>
                      {wf.description && (
                        <div className="text-[11px] text-zinc-500 mt-0.5 line-clamp-1 max-w-md">{wf.description}</div>
                      )}
                    </td>
                    <td className="px-4 py-3"><StatusBadge status={wf.status} /></td>
                    <td className="px-4 py-3 font-mono text-zinc-500">{wf.triggerType}</td>
                    <td className="px-4 py-3 font-mono text-right">{wf.steps.length}</td>
                    <td className="px-4 py-3 font-mono text-right text-zinc-500">v{wf.version}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          onClick={async () => {
                            setRunningId(wf.id);
                            try {
                              await onRun(wf.id, wf.defaultInput || {});
                            } finally {
                              setRunningId(null);
                            }
                          }}
                          disabled={runningId === wf.id}
                          className="btn-primary px-2 py-1 text-xs"
                          title="Run workflow"
                        >
                          <Play className="h-3 w-3" />
                          {runningId === wf.id ? '...' : 'Run'}
                        </button>
                        <button onClick={() => setEditing(wf)} className="btn-secondary px-2 py-1" title="Open builder">
                          <Edit3 className="h-3 w-3" />
                        </button>
                        <button onClick={() => onDuplicate(wf.id)} className="btn-secondary px-2 py-1" title="Duplicate">
                          <Copy className="h-3 w-3" />
                        </button>
                        <button
                          onClick={() => onDelete(wf.id)}
                          className="btn-secondary px-2 py-1 hover:text-red-600"
                          title="Delete"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
