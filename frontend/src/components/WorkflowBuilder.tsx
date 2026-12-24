import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bot,
  CheckCircle2,
  ChevronRight,
  Download,
  FileText,
  GitFork,
  GripVertical,
  History,
  Play,
  Plus,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { api } from '../api';
import { getWorkflowVersions } from '../edgeStore';
import type { AgentDto, StepType, ToolDefinition, WorkflowDto, WorkflowStepDef, WorkflowVersionSnapshot } from '../types';

const STEP_TYPE_META: Record<StepType, { label: string; icon: React.FC<{ className?: string }>; color: string }> = {
  TOOL_CALL: { label: 'Tool Call', icon: Wrench, color: 'text-blue-600 dark:text-blue-400 border-blue-500/30 bg-blue-500/10' },
  AGENT_TASK: { label: 'Agent Task', icon: Bot, color: 'text-emerald-600 dark:text-emerald-400 border-emerald-500/30 bg-emerald-500/10' },
  LLM_PROMPT: { label: 'LLM Prompt', icon: Sparkles, color: 'text-sky-600 dark:text-sky-400 border-sky-500/30 bg-sky-500/10' },
  CONDITION: { label: 'Condition Branch', icon: GitFork, color: 'text-cyan-600 dark:text-cyan-400 border-cyan-500/30 bg-cyan-500/10' },
  HUMAN_APPROVAL: { label: 'Approval Gate', icon: ShieldAlert, color: 'text-amber-600 dark:text-amber-400 border-amber-500/30 bg-amber-500/10' },
  REPORT_GENERATOR: { label: 'Report Generator', icon: FileText, color: 'text-zinc-700 dark:text-zinc-300 border-zinc-400/40 bg-zinc-500/10' },
};

export const WorkflowBuilder: React.FC<{
  workflow: WorkflowDto | null;
  tools: ToolDefinition[];
  agents: AgentDto[];
  onSave: (payload: Partial<WorkflowDto>, existingId?: string) => Promise<WorkflowDto>;
  onRun: (workflowId: string, input: Record<string, unknown>, workflowObj?: WorkflowDto, singleStepId?: string) => Promise<void>;
  onClose: () => void;
}> = ({ workflow, tools, agents, onSave, onRun, onClose }) => {
  const [name, setName] = useState(workflow?.name || 'New Workflow');
  const [description, setDescription] = useState(workflow?.description || '');
  const [triggerType, setTriggerType] = useState<'MANUAL' | 'WEBHOOK' | 'SCHEDULE'>(workflow?.triggerType || 'MANUAL');
  const [status, setStatus] = useState<'DRAFT' | 'ACTIVE' | 'ARCHIVED'>(workflow?.status || 'ACTIVE');
  const [steps, setSteps] = useState<WorkflowStepDef[]>(
    workflow?.steps?.length
      ? workflow.steps
      : [
          {
            id: 'step_1',
            name: 'Log workflow start',
            type: 'TOOL_CALL',
            toolName: 'workflow_log',
            config: { message: 'Started workflow', level: 'INFO', tag: 'builder' },
            maxRetries: 1,
            requireApproval: false,
            description: 'Initial structured log entry',
          },
        ]
  );
  const [defaultInputText, setDefaultInputText] = useState(
    JSON.stringify(workflow?.defaultInput || {}, null, 2)
  );
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [configDraft, setConfigDraft] = useState(
    JSON.stringify(steps[0]?.config || {}, null, 2)
  );
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | undefined>(workflow?.id);
  const [dirty, setDirty] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  const [versions, setVersions] = useState<WorkflowVersionSnapshot[]>(() =>
    workflow?.id ? getWorkflowVersions(workflow.id) : []
  );
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [validating, setValidating] = useState(false);
  const [validationResult, setValidationResult] = useState<{ valid: boolean; errors: string[] } | null>(null);
  const [copiedVar, setCopiedVar] = useState<string | null>(null);

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const handleClose = () => {
    if (dirty && !window.confirm('You have unsaved workflow changes. Discard and leave?')) {
      return;
    }
    onClose();
  };

  const restoreVersion = (snap: WorkflowVersionSnapshot) => {
    setName(snap.name);
    setDescription(snap.description || '');
    setSteps(snap.steps);
    setDefaultInputText(JSON.stringify(snap.defaultInput || {}, null, 2));
    setSelectedIdx(0);
    setConfigDraft(JSON.stringify(snap.steps[0]?.config || {}, null, 2));
    setDirty(true);
    setShowVersions(false);
  };

  const selectStep = (idx: number, currentSteps = steps) => {
    setSelectedIdx(idx);
    setConfigDraft(JSON.stringify(currentSteps[idx]?.config || {}, null, 2));
  };

  const updateSelected = (patch: Partial<WorkflowStepDef>) => {
    setDirty(true);
    setSteps((prev) => prev.map((s, i) => (i === selectedIdx ? { ...s, ...patch } : s)));
  };

  const addStep = (type: StepType) => {
    const id = `step_${steps.length + 1}_${Math.random().toString(36).slice(2, 5)}`;
    const newStep: WorkflowStepDef = {
      id,
      name: STEP_TYPE_META[type].label,
      type,
      toolName: type === 'TOOL_CALL' ? (tools[0]?.name || 'calculator') : null,
      agentId: type === 'AGENT_TASK' ? (agents[0]?.id || null) : null,
      prompt: type === 'LLM_PROMPT' || type === 'AGENT_TASK' || type === 'REPORT_GENERATOR'
        ? 'Analyze the input and summarize key findings.'
        : null,
      config: {},
      maxRetries: type === 'HUMAN_APPROVAL' || type === 'CONDITION' ? 0 : 1,
      requireApproval: type === 'HUMAN_APPROVAL',
      description: '',
      condition: type === 'CONDITION' ? '{{input.stars}} >= 1000' : null,
      nextStepOnTrue: type === 'CONDITION' ? '' : null,
      nextStepOnFalse: type === 'CONDITION' ? '' : null,
    };
    const next = [...steps, newStep];
    setSteps(next);
    setDirty(true);
    setValidationResult(null);
    selectStep(next.length - 1, next);
  };

  const reorderStep = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || toIdx < 0 || toIdx >= steps.length) return;
    let base = steps;
    try {
      const parsed = JSON.parse(configDraft || '{}');
      base = steps.map((s, i) => (i === selectedIdx ? { ...s, config: parsed } : s));
    } catch {
      // keep existing config draft if temporarily incomplete
    }
    const next = [...base];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    setSteps(next);
    setDirty(true);
    setValidationResult(null);
    selectStep(toIdx, next);
  };

  const moveStep = (idx: number, dir: -1 | 1) => {
    reorderStep(idx, idx + dir);
  };

  const removeStep = (idx: number) => {
    if (steps.length <= 1) return;
    const next = steps.filter((_, i) => i !== idx);
    setSteps(next);
    setDirty(true);
    setValidationResult(null);
    selectStep(Math.max(0, Math.min(idx, next.length - 1)), next);
  };

  const buildPayload = (): Partial<WorkflowDto> | null => {
    let defaultInput: Record<string, unknown>;
    try {
      defaultInput = JSON.parse(defaultInputText || '{}');
    } catch {
      setError('Default input must be valid JSON.');
      return null;
    }

    let stepConfig: Record<string, unknown> = {};
    try {
      stepConfig = JSON.parse(configDraft || '{}');
    } catch {
      setError('Selected step config must be valid JSON.');
      return null;
    }

    const syncedSteps = steps.map((s, i) => (i === selectedIdx ? { ...s, config: stepConfig } : s));
    return { name, description, triggerType, status, steps: syncedSteps, defaultInput, triggerConfig: {} };
  };

  const handleSave = async () => {
    setError(null);
    const payload = buildPayload();
    if (!payload) return;
    setSaving(true);
    try {
      const saved = await onSave(payload, savedId);
      setSavedId(saved.id);
      setDirty(false);
      setVersions(getWorkflowVersions(saved.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleValidate = async () => {
    setError(null);
    const payload = buildPayload();
    if (!payload) return;
    setValidating(true);
    try {
      const res = await api.validateWorkflow(payload);
      setValidationResult(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Validation failed');
    } finally {
      setValidating(false);
    }
  };

  const handleExport = () => {
    const payload = buildPayload();
    if (!payload) return;
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'workflow'}.agentforge.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSaveAndRun = async () => {
    setError(null);
    const payload = buildPayload();
    if (!payload) return;
    setRunning(true);
    try {
      const saved = await onSave(payload, savedId);
      setSavedId(saved.id);
      setDirty(false);
      await onRun(saved.id, (payload.defaultInput || {}) as Record<string, unknown>, saved);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Run failed');
    } finally {
      setRunning(false);
    }
  };

  const handleRunSingleStep = async () => {
    setError(null);
    const payload = buildPayload();
    if (!payload || !payload.steps) return;
    const step = payload.steps[selectedIdx];
    if (!step) return;
    setRunning(true);
    try {
      const saved = await onSave(payload, savedId);
      setSavedId(saved.id);
      setDirty(false);
      await onRun(saved.id, (payload.defaultInput || {}) as Record<string, unknown>, saved, step.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Single-step run failed');
    } finally {
      setRunning(false);
    }
  };

  const selected = steps[selectedIdx];

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-zinc-200 dark:border-zinc-800">
        <div className="flex items-center gap-2 min-w-0">
          <button onClick={handleClose} className="btn-secondary px-2 py-1">
            <X className="h-4 w-4" />
          </button>
          <input
            value={name}
            onChange={(e) => { setName(e.target.value); setDirty(true); }}
            className="text-base font-semibold bg-transparent border-b border-transparent focus:border-blue-500 focus:outline-none text-zinc-900 dark:text-zinc-100 w-full sm:w-96"
            placeholder="Workflow name"
          />
          {dirty && (
            <span className="px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 font-mono text-[10px] text-amber-600 dark:text-amber-400 shrink-0">
              unsaved
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={handleValidate} disabled={validating} className="btn-secondary text-xs">
            <CheckCircle2 className="h-3.5 w-3.5" /> {validating ? 'Checking...' : 'Validate'}
          </button>
          <button type="button" onClick={handleExport} className="btn-secondary text-xs" title="Export workflow JSON">
            <Download className="h-3.5 w-3.5" /> Export
          </button>
          {savedId && (
            <button
              type="button"
              onClick={() => {
                setVersions(getWorkflowVersions(savedId));
                setShowVersions((v) => !v);
              }}
              className="btn-secondary text-xs"
            >
              <History className="h-3.5 w-3.5" /> History ({versions.length})
            </button>
          )}
          <button onClick={handleSave} disabled={saving || running} className="btn-secondary text-xs">
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Saving...' : 'Save'}
          </button>
          <button onClick={handleSaveAndRun} disabled={saving || running} className="btn-primary text-xs">
            <Play className="h-3.5 w-3.5" />
            {running ? 'Executing...' : 'Save & Run'}
          </button>
        </div>
      </div>

      {validationResult && (
        <div
          className={`rounded border px-3 py-2 text-xs ${
            validationResult.valid
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
          }`}
        >
          {validationResult.valid ? (
            'Workflow definition is valid — no cycles, unknown tools, or invalid branch targets detected.'
          ) : (
            <ul className="list-disc pl-4 space-y-0.5">
              {validationResult.errors.map((err, i) => <li key={i}>{err}</li>)}
            </ul>
          )}
        </div>
      )}

      {error && (
        <div className="rounded border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {showVersions && (
        <div className="panel p-4 space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Saved Version History</h3>
            <button onClick={() => setShowVersions(false)} className="text-xs text-zinc-500 hover:text-zinc-200">Close</button>
          </div>
          {versions.length === 0 ? (
            <p className="text-xs text-zinc-500">Save this workflow to start capturing version snapshots.</p>
          ) : (
            <div className="divide-y divide-zinc-200 dark:divide-zinc-800 max-h-48 overflow-y-auto">
              {versions.map((v, i) => (
                <div key={`${v.version}-${v.savedAt}-${i}`} className="py-2 flex items-center justify-between text-xs">
                  <div>
                    <span className="font-mono text-zinc-900 dark:text-zinc-100">v{v.version}</span>
                    <span className="text-zinc-500 ml-2">{v.steps.length} steps</span>
                    <span className="text-zinc-400 font-mono text-[11px] ml-2">{new Date(v.savedAt).toLocaleString()}</span>
                  </div>
                  <button type="button" onClick={() => restoreVersion(v)} className="btn-secondary px-2 py-0.5 text-[11px]">
                    Restore
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Left: Metadata & Default Input */}
        <div className="xl:col-span-3 space-y-4">
          <div className="panel p-4 space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Configuration</h3>
            <div>
              <label className="label">Description</label>
              <textarea
                className="input-field min-h-[68px]"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe what this workflow accomplishes"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="label">Trigger</label>
                <select
                  className="input-field"
                  value={triggerType}
                  onChange={(e) => setTriggerType(e.target.value as 'MANUAL' | 'WEBHOOK' | 'SCHEDULE')}
                >
                  <option value="MANUAL">Manual</option>
                  <option value="WEBHOOK">Webhook</option>
                  <option value="SCHEDULE">Schedule</option>
                </select>
              </div>
              <div>
                <label className="label">Status</label>
                <select
                  className="input-field"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as 'DRAFT' | 'ACTIVE' | 'ARCHIVED')}
                >
                  <option value="ACTIVE">Active</option>
                  <option value="DRAFT">Draft</option>
                  <option value="ARCHIVED">Archived</option>
                </select>
              </div>
            </div>
            <div>
              <label className="label">Default Run Input (JSON)</label>
              <textarea
                className="input-field font-mono text-xs min-h-[110px]"
                value={defaultInputText}
                onChange={(e) => setDefaultInputText(e.target.value)}
              />
              <p className="text-[11px] text-zinc-500 mt-1">
                Reference in steps via <code className="font-mono">{'{{input.key}}'}</code>
              </p>
            </div>
          </div>

          <div className="panel p-4 space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 mb-2">Add Step</h3>
            {(Object.keys(STEP_TYPE_META) as StepType[]).map((type) => {
              const meta = STEP_TYPE_META[type];
              return (
                <button
                  key={type}
                  type="button"
                  onClick={() => addStep(type)}
                  className="w-full flex items-center justify-between px-2.5 py-2 rounded border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800/60 text-xs transition-colors"
                >
                  <span className="flex items-center gap-2 font-medium text-zinc-800 dark:text-zinc-200">
                    <meta.icon className="h-3.5 w-3.5 text-zinc-500" />
                    {meta.label}
                  </span>
                  <Plus className="h-3.5 w-3.5 text-zinc-400" />
                </button>
              );
            })}
          </div>
        </div>

        {/* Center: Sequential Visual Pipeline */}
        <div className="xl:col-span-5">
          <div className="panel p-4 min-h-[460px]">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Sequential Pipeline ({steps.length} steps)
              </h3>
              <span className="text-[11px] font-mono text-zinc-500">Trigger: {triggerType}</span>
            </div>

            <div className="flex flex-col items-center">
              <div className="w-full rounded border border-dashed border-zinc-300 dark:border-zinc-700 px-3 py-2 text-center text-[11px] font-mono text-zinc-500">
                START &middot; {triggerType} TRIGGER
              </div>

              {steps.map((step, idx) => {
                const meta = STEP_TYPE_META[step.type] || STEP_TYPE_META.TOOL_CALL;
                const isSelected = idx === selectedIdx;
                return (
                  <React.Fragment key={`${step.id}-${idx}`}>
                    <div className="h-5 w-px bg-zinc-300 dark:bg-zinc-700" />
                    <div
                      draggable
                      onDragStart={() => setDragIdx(idx)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        if (dragIdx !== null) reorderStep(dragIdx, idx);
                        setDragIdx(null);
                      }}
                      onDragEnd={() => setDragIdx(null)}
                      onClick={() => {
                        try {
                          const parsed = JSON.parse(configDraft || '{}');
                          const synced = steps.map((s, i) => (i === selectedIdx ? { ...s, config: parsed } : s));
                          setSteps(synced);
                          selectStep(idx, synced);
                        } catch {
                          selectStep(idx);
                        }
                      }}
                      className={`w-full rounded-md border p-3 cursor-pointer transition-colors ${
                        dragIdx === idx ? 'opacity-50' : ''
                      } ${
                        isSelected
                          ? 'border-blue-500 bg-blue-50/40 dark:bg-blue-950/20'
                          : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-zinc-400 dark:hover:border-zinc-700'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2 min-w-0">
                          <GripVertical className="h-4 w-4 text-zinc-400 mt-1.5 shrink-0 cursor-grab" />
                          <div className={`h-7 w-7 rounded border flex items-center justify-center shrink-0 ${meta.color}`}>
                            <meta.icon className="h-3.5 w-3.5" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="text-[10px] font-mono text-zinc-400">#{idx + 1}</span>
                              <span className="text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">
                                {step.name}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[11px] font-mono text-zinc-500">
                              <span>{step.id}</span>
                              {step.toolName && <span className="text-blue-600 dark:text-blue-400">{step.toolName}</span>}
                              {step.type === 'CONDITION' && (
                                <span className="text-cyan-600 dark:text-cyan-400 truncate max-w-[200px]">
                                  {step.condition}
                                  {step.nextStepOnTrue ? ` · T→${step.nextStepOnTrue}` : ''}
                                  {step.nextStepOnFalse ? ` · F→${step.nextStepOnFalse}` : ''}
                                </span>
                              )}
                              {step.requireApproval && <span className="text-amber-600 dark:text-amber-400">approval</span>}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => moveStep(idx, -1)}
                            disabled={idx === 0}
                            className="p-1 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 disabled:opacity-30"
                            title="Move up"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveStep(idx, 1)}
                            disabled={idx === steps.length - 1}
                            className="p-1 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 disabled:opacity-30"
                            title="Move down"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeStep(idx)}
                            disabled={steps.length <= 1}
                            className="p-1 rounded hover:bg-red-100 dark:hover:bg-red-950/60 text-zinc-500 hover:text-red-600 disabled:opacity-30"
                            title="Remove step"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </React.Fragment>
                );
              })}

              <div className="h-5 w-px bg-zinc-300 dark:bg-zinc-700" />
              <div className="w-full rounded border border-dashed border-zinc-300 dark:border-zinc-700 px-3 py-2 text-center text-[11px] font-mono text-zinc-500">
                END &middot; PERSIST EXECUTION HISTORY
              </div>
            </div>
          </div>
        </div>

        {/* Right: Step Inspector */}
        <div className="xl:col-span-4">
          {selected && (
            <div className="panel p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800 pb-2 gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1">
                  Step Inspector <ChevronRight className="h-3 w-3" /> #{selectedIdx + 1}
                </h3>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={saving || running}
                    onClick={handleRunSingleStep}
                    className="btn-secondary px-2 py-0.5 text-[11px]"
                    title="Execute only this single step (saves API quota)"
                  >
                    <Play className="h-3 w-3" /> Run Step Only
                  </button>
                  <span className="font-mono text-[11px] text-zinc-400">{selected.type}</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="label">Step ID</label>
                  <input
                    className="input-field font-mono text-xs"
                    value={selected.id}
                    onChange={(e) => updateSelected({ id: e.target.value.replace(/[^a-zA-Z0-9_-]/g, '_') })}
                  />
                </div>
                <div>
                  <label className="label">Max Retries</label>
                  <input
                    type="number"
                    min={0}
                    max={5}
                    className="input-field font-mono"
                    value={selected.maxRetries}
                    onChange={(e) => updateSelected({ maxRetries: Number(e.target.value) })}
                  />
                </div>
              </div>

              <div>
                <label className="label">Step Name</label>
                <input
                  className="input-field"
                  value={selected.name}
                  onChange={(e) => updateSelected({ name: e.target.value })}
                />
              </div>

              <div>
                <label className="label">Description / Approval Prompt</label>
                <input
                  className="input-field"
                  value={selected.description || ''}
                  onChange={(e) => updateSelected({ description: e.target.value })}
                />
              </div>

              {selected.type === 'CONDITION' && (
                <div className="space-y-3 pt-1">
                  <div>
                    <label className="label">Condition Expression (safe comparator, no eval)</label>
                    <input
                      className="input-field font-mono text-xs"
                      value={selected.condition || ''}
                      onChange={(e) => updateSelected({ condition: e.target.value })}
                      placeholder="{{input.stars}} >= 1000"
                    />
                    <p className="text-[11px] text-zinc-500 mt-1">
                      Supports <code className="font-mono">== != &gt; &lt; &gt;= &lt;=</code> and booleans.
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="label">On True → Step</label>
                      <select
                        className="input-field font-mono text-xs"
                        value={selected.nextStepOnTrue || ''}
                        onChange={(e) => updateSelected({ nextStepOnTrue: e.target.value })}
                      >
                        <option value="">Next sequential</option>
                        <option value="END">END</option>
                        {steps.filter((_, i) => i > selectedIdx).map((s) => (
                          <option key={s.id} value={s.id}>{s.id}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="label">On False → Step</label>
                      <select
                        className="input-field font-mono text-xs"
                        value={selected.nextStepOnFalse || ''}
                        onChange={(e) => updateSelected({ nextStepOnFalse: e.target.value })}
                      >
                        <option value="">Next sequential</option>
                        <option value="END">END</option>
                        {steps.filter((_, i) => i > selectedIdx).map((s) => (
                          <option key={s.id} value={s.id}>{s.id}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              )}

              {selected.type === 'TOOL_CALL' && (
                <div>
                  <label className="label">Registered Tool</label>
                  <select
                    className="input-field font-mono"
                    value={selected.toolName || ''}
                    onChange={(e) => updateSelected({ toolName: e.target.value })}
                  >
                    {tools.map((t) => (
                      <option key={t.name} value={t.name}>{t.name}</option>
                    ))}
                  </select>
                </div>
              )}

              {selected.type === 'AGENT_TASK' && (
                <div>
                  <label className="label">Assigned AI Agent</label>
                  <select
                    className="input-field"
                    value={selected.agentId || ''}
                    onChange={(e) => updateSelected({ agentId: e.target.value })}
                  >
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>{a.name} (max {a.maxSteps} steps)</option>
                    ))}
                  </select>
                </div>
              )}

              {/* Clickable Interpolation Variable Chips */}
              {(() => {
                let inputKeys: string[] = [];
                try {
                  const obj = JSON.parse(defaultInputText || '{}');
                  if (obj && typeof obj === 'object') inputKeys = Object.keys(obj);
                } catch { /* ignore */ }
                const priorStepIds = steps.slice(0, selectedIdx).map((s) => s.id);
                const tokens = [
                  ...inputKeys.map((k) => `{{input.${k}}}`),
                  ...priorStepIds.slice(-4).map((sid) => `{{steps.${sid}.output}}`),
                ];
                if (!tokens.length) return null;
                return (
                  <div className="rounded border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-2">
                    <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-1">
                      Available Variables (click to copy)
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {tokens.map((tok) => (
                        <button
                          key={tok}
                          type="button"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(tok);
                              setCopiedVar(tok);
                              setTimeout(() => setCopiedVar(null), 1200);
                            } catch { /* ignore */ }
                          }}
                          className="px-1.5 py-0.5 rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 font-mono text-[10px] text-zinc-700 dark:text-zinc-300 hover:border-blue-500"
                        >
                          {copiedVar === tok ? 'Copied!' : tok}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {(selected.type === 'AGENT_TASK' || selected.type === 'LLM_PROMPT' || selected.type === 'REPORT_GENERATOR') && (
                <div>
                  <label className="label">Objective / Prompt Template</label>
                  <textarea
                    className="input-field font-mono text-xs min-h-[100px]"
                    value={selected.prompt || ''}
                    onChange={(e) => updateSelected({ prompt: e.target.value })}
                  />
                </div>
              )}

              {selected.type === 'TOOL_CALL' && (
                <div>
                  <label className="label">Tool Arguments (JSON)</label>
                  <textarea
                    className="input-field font-mono text-xs min-h-[130px]"
                    value={configDraft}
                    onChange={(e) => { setConfigDraft(e.target.value); setDirty(true); }}
                  />
                  <p className="text-[11px] text-zinc-500 mt-1">
                    Supports <code className="font-mono">{'{{input.field}}'}</code> and <code className="font-mono">{'{{steps.stepId.output.field}}'}</code>
                  </p>
                </div>
              )}

              <label className="flex items-center gap-2 pt-1 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={selected.requireApproval || selected.type === 'HUMAN_APPROVAL'}
                  disabled={selected.type === 'HUMAN_APPROVAL'}
                  onChange={(e) => updateSelected({ requireApproval: e.target.checked })}
                  className="rounded border-zinc-400 text-blue-600 focus:ring-blue-500"
                />
                Pause for human approval before continuing
              </label>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
