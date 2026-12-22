import React, { useState } from 'react';
import { Bot, Plus, Save, Trash2, X } from 'lucide-react';
import type { AgentDto, ToolDefinition } from '../types';
import { EmptyState } from '../components/EmptyState';

export const AgentsPage: React.FC<{
  agents: AgentDto[];
  tools: ToolDefinition[];
  onCreate: (payload: Partial<AgentDto>) => Promise<void>;
  onUpdate: (id: string, payload: Partial<AgentDto>) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}> = ({ agents, tools, onCreate, onUpdate, onDelete }) => {
  const [editing, setEditing] = useState<Partial<AgentDto> | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const openNew = () => {
    setEditingId(null);
    setError(null);
    setEditing({
      name: '',
      description: '',
      systemPrompt: 'Use registered tools with validated arguments and return concise structured findings.',
      modelName: 'auto',
      maxSteps: 6,
      maxDurationSeconds: 90,
      maxRetries: 2,
      tokenBudget: 6000,
      allowedTools: ['calculator', 'datetime', 'text_json', 'workflow_log'],
      active: true,
    });
  };

  const openEdit = (agent: AgentDto) => {
    setEditingId(agent.id);
    setError(null);
    setEditing({ ...agent });
  };

  const toggleTool = (toolName: string) => {
    if (!editing) return;
    const current = editing.allowedTools || [];
    const next = current.includes(toolName)
      ? current.filter((t) => t !== toolName)
      : [...current, toolName];
    setEditing({ ...editing, allowedTools: next });
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    setError(null);
    try {
      if (editingId) {
        await onUpdate(editingId, editing);
      } else {
        await onCreate(editing);
      }
      setEditing(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save agent');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">Agents</h2>
          <p className="text-xs text-zinc-500 mt-0.5">Configure AI agent prompts, tool permissions, and bounded execution limits.</p>
        </div>
        <button onClick={openNew} className="btn-primary">
          <Plus className="h-3.5 w-3.5" /> New Agent
        </button>
      </div>

      {editing && (
        <form onSubmit={save} className="panel p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800 pb-2.5">
            <h3 className="text-sm font-semibold">{editingId ? 'Edit Agent' : 'Create AI Agent'}</h3>
            <button type="button" onClick={() => setEditing(null)} className="p-1 text-zinc-500 hover:text-zinc-800">
              <X className="h-4 w-4" />
            </button>
          </div>
          {error && (
            <div className="rounded border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="label">Name</label>
              <input
                className="input-field"
                value={editing.name || ''}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="label">Model (use &ldquo;auto&rdquo; for configured provider)</label>
              <input
                className="input-field font-mono"
                value={editing.modelName || 'auto'}
                onChange={(e) => setEditing({ ...editing, modelName: e.target.value })}
              />
            </div>
          </div>
          <div>
            <label className="label">Description</label>
            <input
              className="input-field"
              value={editing.description || ''}
              onChange={(e) => setEditing({ ...editing, description: e.target.value })}
            />
          </div>
          <div>
            <label className="label">System Prompt</label>
            <textarea
              className="input-field min-h-[84px]"
              value={editing.systemPrompt || ''}
              onChange={(e) => setEditing({ ...editing, systemPrompt: e.target.value })}
              required
            />
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div>
              <label className="label">Max Steps</label>
              <input
                type="number"
                min={1}
                max={20}
                className="input-field font-mono"
                value={editing.maxSteps ?? 6}
                onChange={(e) => setEditing({ ...editing, maxSteps: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="label">Timeout (sec)</label>
              <input
                type="number"
                min={5}
                max={600}
                className="input-field font-mono"
                value={editing.maxDurationSeconds ?? 90}
                onChange={(e) => setEditing({ ...editing, maxDurationSeconds: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="label">Max Retries</label>
              <input
                type="number"
                min={0}
                max={5}
                className="input-field font-mono"
                value={editing.maxRetries ?? 2}
                onChange={(e) => setEditing({ ...editing, maxRetries: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="label">Token Budget</label>
              <input
                type="number"
                min={100}
                max={50000}
                className="input-field font-mono"
                value={editing.tokenBudget ?? 6000}
                onChange={(e) => setEditing({ ...editing, tokenBudget: Number(e.target.value) })}
              />
            </div>
          </div>
          <div>
            <label className="label">Authorized Tools</label>
            <div className="flex flex-wrap gap-2 mt-1">
              {tools.map((t) => {
                const checked = (editing.allowedTools || []).includes(t.name);
                return (
                  <button
                    key={t.name}
                    type="button"
                    onClick={() => toggleTool(t.name)}
                    className={`px-2.5 py-1 rounded border font-mono text-xs transition-colors ${
                      checked
                        ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                        : 'border-zinc-300 dark:border-zinc-700 text-zinc-500'
                    }`}
                  >
                    {t.name}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-zinc-200 dark:border-zinc-800">
            <button type="button" onClick={() => setEditing(null)} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={saving} className="btn-primary">
              <Save className="h-3.5 w-3.5" /> {saving ? 'Saving...' : 'Save Agent'}
            </button>
          </div>
        </form>
      )}

      {agents.length === 0 ? (
        <EmptyState
          icon={Bot}
          title="No agents configured"
          description="Define an AI agent with bounded execution limits and an explicit tool allowlist."
          action={<button onClick={openNew} className="btn-primary">Create Agent</button>}
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {agents.map((a) => (
            <div key={a.id} className="panel p-4 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">{a.name}</h3>
                    <p className="text-xs text-zinc-500 mt-0.5">{a.description || 'No description'}</p>
                  </div>
                  <span className="font-mono text-[11px] px-2 py-0.5 rounded border border-zinc-200 dark:border-zinc-800 text-zinc-500">
                    {a.modelName}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-2 mt-4 pt-3 border-t border-zinc-200 dark:border-zinc-800 text-[11px]">
                  <div><span className="text-zinc-500 block">Steps</span><span className="font-mono font-medium">{a.maxSteps}</span></div>
                  <div><span className="text-zinc-500 block">Timeout</span><span className="font-mono font-medium">{a.maxDurationSeconds}s</span></div>
                  <div><span className="text-zinc-500 block">Retries</span><span className="font-mono font-medium">{a.maxRetries}</span></div>
                  <div><span className="text-zinc-500 block">Budget</span><span className="font-mono font-medium">{a.tokenBudget}</span></div>
                </div>
                <div className="flex flex-wrap gap-1.5 mt-3">
                  {a.allowedTools.map((t) => (
                    <span key={t} className="px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 font-mono text-[10px] text-zinc-700 dark:text-zinc-300">
                      {t}
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex justify-end gap-1.5 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                <button onClick={() => openEdit(a)} className="btn-secondary px-2.5 py-1 text-xs">Configure</button>
                <button onClick={() => onDelete(a.id)} className="btn-secondary px-2 py-1 hover:text-red-600" title="Delete">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
