import React, { useEffect, useRef, useState } from 'react';
import {
  BookMarked,
  Copy,
  Download,
  Edit3,
  GitBranch,
  History,
  Layers,
  Play,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api';
import { listSavedPrompts, savePrompts } from '../edgeStore';
import type { AgentDto, SavedPrompt, ToolDefinition, WorkflowDto, WorkflowTemplate } from '../types';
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
  onRun: (id: string, input: Record<string, unknown>, async?: boolean, workflowObj?: WorkflowDto, singleStepId?: string) => Promise<void>;
}> = ({ workflows, tools, agents, onCreate, onUpdate, onDuplicate, onDelete, onRun }) => {
  const [view, setView] = useState<'list' | 'templates' | 'prompts'>('list');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [importError, setImportError] = useState<string | null>(null);
  const [editing, setEditing] = useState<WorkflowDto | Partial<WorkflowDto> | 'new' | null>(null);
  const [runModalWf, setRunModalWf] = useState<WorkflowDto | null>(null);
  const [runInputText, setRunInputText] = useState('{}');
  const [runAsync, setRunAsync] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [templates, setTemplates] = useState<WorkflowTemplate[]>([]);
  const [prompts, setPrompts] = useState<SavedPrompt[]>(() => listSavedPrompts());
  const [editingPrompt, setEditingPrompt] = useState<SavedPrompt | null>(null);
  const [promptHistoryId, setPromptHistoryId] = useState<string | null>(null);
  const [copiedPromptId, setCopiedPromptId] = useState<string | null>(null);
  const inFlightRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api.listTemplates().then(setTemplates).catch(() => {});
  }, []);

  const openRunModal = (wf: WorkflowDto) => {
    if (inFlightRef.current) return;
    setRunModalWf(wf);
    setRunInputText(JSON.stringify(wf.defaultInput || {}, null, 2));
    setRunAsync(false);
    setRunError(null);
  };

  const confirmRun = async () => {
    if (!runModalWf || inFlightRef.current) return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(runInputText || '{}');
    } catch {
      setRunError('Input payload must be valid JSON.');
      return;
    }
    inFlightRef.current = true;
    setRunningId(runModalWf.id);
    setRunError(null);
    try {
      await onRun(runModalWf.id, parsed, runAsync, runModalWf);
      setRunModalWf(null);
    } catch (e) {
      setRunError(e instanceof Error ? e.message : 'Execution failed to start');
    } finally {
      inFlightRef.current = false;
      setRunningId(null);
    }
  };

  const exportWorkflow = (wf: WorkflowDto) => {
    const payload = {
      name: wf.name,
      description: wf.description || '',
      triggerType: wf.triggerType,
      status: wf.status,
      defaultInput: wf.defaultInput || {},
      steps: wf.steps || [],
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${wf.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'workflow'}.agentforge.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportError(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<WorkflowDto>;
      if (!parsed || !parsed.name || !Array.isArray(parsed.steps) || parsed.steps.length === 0) {
        setImportError('Invalid workflow JSON: requires non-empty "name" and "steps" array.');
        return;
      }
      const check = await api.validateWorkflow(parsed);
      if (!check.valid) {
        setImportError(`Import validation failed: ${check.errors.join(' ')}`);
        return;
      }
      await onCreate({
        name: parsed.name,
        description: parsed.description || '',
        triggerType: parsed.triggerType || 'MANUAL',
        status: parsed.status || 'DRAFT',
        defaultInput: parsed.defaultInput || {},
        steps: parsed.steps,
        triggerConfig: {},
      });
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to import workflow JSON.');
    }
  };

  const useTemplate = (tpl: WorkflowTemplate) => {
    setEditing({
      name: tpl.name,
      description: tpl.description,
      triggerType: 'MANUAL',
      status: 'ACTIVE',
      defaultInput: tpl.defaultInput,
      steps: tpl.steps.map((s) => ({ ...s, config: { ...(s.config || {}) } })),
    });
    setView('list');
  };

  const persistPrompts = (next: SavedPrompt[]) => {
    setPrompts(next);
    savePrompts(next);
  };

  const savePromptEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPrompt || !editingPrompt.title.trim()) return;
    const now = new Date().toISOString();
    const existing = prompts.find((p) => p.id === editingPrompt.id);
    let updated: SavedPrompt;
    if (existing) {
      const prevVersion = existing.version || 1;
      const history = existing.content !== editingPrompt.content
        ? [{ version: prevVersion, content: existing.content, savedAt: existing.updatedAt }, ...(existing.history || [])].slice(0, 10)
        : existing.history || [];
      updated = {
        ...editingPrompt,
        version: existing.content !== editingPrompt.content ? prevVersion + 1 : prevVersion,
        history,
        updatedAt: now,
      };
    } else {
      updated = { ...editingPrompt, version: 1, history: [], updatedAt: now };
    }
    persistPrompts(existing ? prompts.map((p) => (p.id === updated.id ? updated : p)) : [updated, ...prompts]);
    setEditingPrompt(null);
  };

  const restorePromptVersion = (prompt: SavedPrompt, content: string) => {
    const now = new Date().toISOString();
    const prevVersion = prompt.version || 1;
    const updated: SavedPrompt = {
      ...prompt,
      content,
      version: prevVersion + 1,
      history: [{ version: prevVersion, content: prompt.content, savedAt: prompt.updatedAt }, ...(prompt.history || [])].slice(0, 10),
      updatedAt: now,
    };
    persistPrompts(prompts.map((p) => (p.id === updated.id ? updated : p)));
    setPromptHistoryId(null);
  };

  if (editing) {
    const wfProp = editing === 'new' ? null : (editing as WorkflowDto);
    return (
      <WorkflowBuilder
        workflow={wfProp}
        tools={tools}
        agents={agents}
        onSave={async (payload, existingId) => {
          const saved = existingId ? await onUpdate(existingId, payload) : await onCreate(payload);
          return saved;
        }}
        onRun={async (id, input, wfObj, singleStepId) => {
          await onRun(id, input, false, wfObj, singleStepId);
        }}
        onClose={() => setEditing(null)}
      />
    );
  }

  const filtered = workflows.filter((w) => {
    if (statusFilter && w.status !== statusFilter) return false;
    return `${w.name} ${w.description || ''}`.toLowerCase().includes(search.toLowerCase());
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">Workflows</h2>
          <p className="text-xs text-zinc-500 mt-0.5">Construct pipelines, import/export JSON, launch templates, and version prompts.</p>
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportFile}
            className="hidden"
          />
          <button onClick={() => fileInputRef.current?.click()} className="btn-secondary text-xs">
            <Upload className="h-3.5 w-3.5" /> Import JSON
          </button>
          <button onClick={() => setEditing('new')} className="btn-primary text-xs">
            <Plus className="h-3.5 w-3.5" /> New Workflow
          </button>
        </div>
      </div>

      {importError && (
        <div className="rounded border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span>{importError}</span>
          <button onClick={() => setImportError(null)} className="p-0.5"><X className="h-3.5 w-3.5" /></button>
        </div>
      )}

      {/* Sub-navigation tabs */}
      <div className="flex items-center gap-1 border-b border-zinc-200 dark:border-zinc-800 overflow-x-auto">
        <button
          onClick={() => setView('list')}
          className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
            view === 'list' ? 'border-blue-600 text-zinc-900 dark:text-zinc-100' : 'border-transparent text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300'
          }`}
        >
          <GitBranch className="h-3.5 w-3.5" /> Workflows ({workflows.length})
        </button>
        <button
          onClick={() => setView('templates')}
          className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
            view === 'templates' ? 'border-blue-600 text-zinc-900 dark:text-zinc-100' : 'border-transparent text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300'
          }`}
        >
          <Layers className="h-3.5 w-3.5" /> Templates ({templates.length})
        </button>
        <button
          onClick={() => setView('prompts')}
          className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
            view === 'prompts' ? 'border-blue-600 text-zinc-900 dark:text-zinc-100' : 'border-transparent text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300'
          }`}
        >
          <BookMarked className="h-3.5 w-3.5" /> Prompt Library ({prompts.length})
        </button>
      </div>

      {view === 'list' && (
        <>
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1 max-w-sm">
              <Search className="h-3.5 w-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 pl-9 pr-3 py-1.5 text-sm text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-500 focus:outline-none focus:ring-1 focus:ring-blue-500 focus:border-blue-500 transition-colors"
                placeholder="Search workflows..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <select
              className="input-field sm:w-40 text-xs"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">All statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="DRAFT">Draft</option>
              <option value="ARCHIVED">Archived</option>
            </select>
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              icon={GitBranch}
              title="No workflows found"
              description="Create a workflow, import JSON, or start from a reusable template."
              action={
                <button onClick={() => setView('templates')} className="btn-primary">
                  <Layers className="h-3.5 w-3.5" /> Browse Templates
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
                        <td className="px-4 py-3 font-mono tabular-nums text-right">{wf.steps.length}</td>
                        <td className="px-4 py-3 font-mono tabular-nums text-right text-zinc-500">v{wf.version}</td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              onClick={() => openRunModal(wf)}
                              disabled={Boolean(runningId)}
                              className="btn-primary px-2 py-1 text-xs"
                              title="Run only this workflow"
                            >
                              <Play className="h-3 w-3" />
                              {runningId === wf.id ? 'Running...' : 'Run'}
                            </button>
                            <button onClick={() => setEditing(wf)} className="btn-secondary px-2 py-1" title="Open builder">
                              <Edit3 className="h-3 w-3" />
                            </button>
                            <button onClick={() => exportWorkflow(wf)} className="btn-secondary px-2 py-1" title="Export JSON">
                              <Download className="h-3 w-3" />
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
        </>
      )}

      {view === 'templates' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {templates.map((tpl) => (
            <div key={tpl.id} className="panel p-4 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-500">
                    {tpl.category}
                  </span>
                  <span className="font-mono text-[11px] text-zinc-400">{tpl.steps.length} steps</span>
                </div>
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 mt-2">{tpl.name}</h3>
                <p className="text-xs text-zinc-500 mt-1">{tpl.description}</p>
              </div>
              <button onClick={() => useTemplate(tpl)} className="btn-secondary w-full text-xs">
                <Plus className="h-3.5 w-3.5" /> Use Template
              </button>
            </div>
          ))}
        </div>
      )}

      {view === 'prompts' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              onClick={() =>
                setEditingPrompt({
                  id: `prompt-${Date.now()}`,
                  title: '',
                  category: 'Engineering',
                  content: '',
                  version: 1,
                  history: [],
                  updatedAt: new Date().toISOString(),
                })
              }
              className="btn-secondary text-xs"
            >
              <Plus className="h-3.5 w-3.5" /> New Prompt
            </button>
          </div>

          {editingPrompt && (
            <form onSubmit={savePromptEdit} className="panel p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="label">Prompt Title</label>
                  <input
                    className="input-field"
                    value={editingPrompt.title}
                    onChange={(e) => setEditingPrompt({ ...editingPrompt, title: e.target.value })}
                    required
                  />
                </div>
                <div>
                  <label className="label">Category</label>
                  <input
                    className="input-field"
                    value={editingPrompt.category}
                    onChange={(e) => setEditingPrompt({ ...editingPrompt, category: e.target.value })}
                  />
                </div>
              </div>
              <div>
                <label className="label">Prompt Content (supports {'{{input.field}}'} and {'{{steps.id.output}}'})</label>
                <textarea
                  className="input-field font-mono text-xs min-h-[110px]"
                  value={editingPrompt.content}
                  onChange={(e) => setEditingPrompt({ ...editingPrompt, content: e.target.value })}
                  required
                />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setEditingPrompt(null)} className="btn-secondary text-xs">Cancel</button>
                <button type="submit" className="btn-primary text-xs">Save New Version</button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {prompts.map((p) => {
              const historyOpen = promptHistoryId === p.id;
              return (
                <div key={p.id} className="panel p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">{p.title}</h3>
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-500">
                          v{p.version || 1}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono text-zinc-500 uppercase">{p.category}</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(p.content);
                            setCopiedPromptId(p.id);
                            setTimeout(() => setCopiedPromptId(null), 1500);
                          } catch { /* ignore */ }
                        }}
                        className="btn-secondary px-2 py-1 text-[11px]"
                      >
                        <Copy className="h-3 w-3" /> {copiedPromptId === p.id ? 'Copied' : 'Copy'}
                      </button>
                      {(p.history?.length || 0) > 0 && (
                        <button
                          onClick={() => setPromptHistoryId(historyOpen ? null : p.id)}
                          className="btn-secondary px-2 py-1"
                          title="Version history"
                        >
                          <History className="h-3 w-3" />
                        </button>
                      )}
                      <button onClick={() => setEditingPrompt(p)} className="btn-secondary px-2 py-1" title="Edit">
                        <Edit3 className="h-3 w-3" />
                      </button>
                      <button
                        onClick={() => persistPrompts(prompts.filter((x) => x.id !== p.id))}
                        className="btn-secondary px-2 py-1 hover:text-red-600"
                        title="Delete"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  <pre className="code-block max-h-28 whitespace-pre-wrap text-[11px]">{p.content}</pre>
                  {historyOpen && p.history && (
                    <div className="border-t border-zinc-200 dark:border-zinc-800 pt-2 space-y-1.5">
                      <div className="text-[10px] uppercase tracking-wider text-zinc-500">Previous Versions</div>
                      {p.history.map((h) => (
                        <div key={`${p.id}-v${h.version}`} className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-mono text-zinc-500 truncate">
                            v{h.version} &middot; {new Date(h.savedAt).toLocaleString()}
                          </span>
                          <button
                            onClick={() => restorePromptVersion(p, h.content)}
                            className="text-blue-600 dark:text-blue-400 hover:underline shrink-0"
                          >
                            Restore
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {runModalWf && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="panel w-full max-w-lg p-5 space-y-4">
            <div className="flex items-start justify-between border-b border-zinc-200 dark:border-zinc-800 pb-3">
              <div>
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Execute Workflow</h3>
                <p className="text-xs text-zinc-500 mt-0.5">{runModalWf.name}</p>
              </div>
              <button onClick={() => setRunModalWf(null)} className="p-1 text-zinc-500 hover:text-zinc-800">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label className="label">Runtime Input (JSON)</label>
              <textarea
                className="input-field font-mono text-xs min-h-[140px]"
                value={runInputText}
                onChange={(e) => setRunInputText(e.target.value)}
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={runAsync}
                onChange={(e) => setRunAsync(e.target.checked)}
                className="rounded border-zinc-400 text-blue-600 focus:ring-blue-500"
              />
              Run asynchronously (supported on Spring Boot backend)
            </label>
            {runError && (
              <div className="rounded border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                {runError}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2 border-t border-zinc-200 dark:border-zinc-800">
              <button onClick={() => setRunModalWf(null)} className="btn-secondary">Cancel</button>
              <button onClick={confirmRun} disabled={Boolean(runningId)} className="btn-primary">
                <Play className="h-3.5 w-3.5" />
                {runningId === runModalWf.id ? 'Starting...' : 'Start Execution'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
