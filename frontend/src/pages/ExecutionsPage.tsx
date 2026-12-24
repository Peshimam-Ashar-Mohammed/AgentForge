import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Code2,
  Download,
  FileText,
  GitCompare,
  RotateCcw,
  Search,
  StopCircle,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../api';
import type { ExecutionDetail, WorkflowExecution } from '../types';
import { StatusBadge } from '../components/StatusBadge';
import { EmptyState } from '../components/EmptyState';
import { AiOutputViewer } from '../components/AiOutputViewer';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import { extractPrimaryReport, extractStepAiText } from '../utils/outputExtractor';

export const ExecutionsPage: React.FC<{
  executions: WorkflowExecution[];
  selectedExecutionId: string | null;
  onSelectExecution: (id: string | null) => void;
  onRefresh: () => Promise<void>;
}> = ({ executions, selectedExecutionId, onSelectExecution, onRefresh }) => {
  const [filter, setFilter] = useState<string>('');
  const [search, setSearch] = useState('');
  const [detail, setDetail] = useState<ExecutionDetail | null>(null);
  const [expandedStep, setExpandedStep] = useState<string | null>(null);
  const [stepRawMode, setStepRawMode] = useState<Record<string, boolean>>({});
  const [decisionNote, setDecisionNote] = useState('');
  const [acting, setActing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareId, setCompareId] = useState<string>('');
  const [compareDetail, setCompareDetail] = useState<ExecutionDetail | null>(null);

  const loadDetail = async (id: string) => {
    try {
      const d = await api.getExecution(id);
      setDetail(d);
    } catch {
      setDetail(null);
    }
  };

  useEffect(() => {
    if (selectedExecutionId) {
      loadDetail(selectedExecutionId);
    } else if (executions.length > 0) {
      onSelectExecution(executions[0].id);
    } else {
      setDetail(null);
    }
  }, [selectedExecutionId, executions.length]);

  useEffect(() => {
    const hasActive = executions.some((e) => e.status === 'RUNNING' || e.status === 'PENDING');
    if (!hasActive) return;
    const timer = setInterval(async () => {
      await onRefresh();
      if (selectedExecutionId) await loadDetail(selectedExecutionId);
    }, 2000);
    return () => clearInterval(timer);
  }, [executions, selectedExecutionId, onRefresh]);

  const primaryReport = useMemo(() => (detail ? extractPrimaryReport(detail) : null), [detail]);
  const compareReport = useMemo(() => (compareDetail ? extractPrimaryReport(compareDetail) : null), [compareDetail]);

  const loadCompare = async (id: string) => {
    setCompareId(id);
    if (!id) {
      setCompareDetail(null);
      return;
    }
    try {
      setCompareDetail(await api.getExecution(id));
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Failed to load execution for comparison');
    }
  };

  const exportExecutionJson = () => {
    if (!detail) return;
    const blob = new Blob([JSON.stringify(detail, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `agentforge-exec-${detail.execution.id.slice(0, 8)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDecision = async (approvalId: string, approved: boolean) => {
    setActing(true);
    setActionError(null);
    try {
      await api.decideApproval(approvalId, approved, decisionNote, detail || undefined);
      setDecisionNote('');
      await onRefresh();
      if (selectedExecutionId) await loadDetail(selectedExecutionId);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Approval action failed');
    } finally {
      setActing(false);
    }
  };

  const handleRerun = async (id: string) => {
    if (acting) return;
    setActing(true);
    setActionError(null);
    try {
      const fresh = await api.rerunExecution(id);
      await onRefresh();
      onSelectExecution(fresh.id);
      await loadDetail(fresh.id);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Re-run failed');
    } finally {
      setActing(false);
    }
  };

  const handleCancel = async (id: string) => {
    setActing(true);
    setActionError(null);
    try {
      await api.cancelExecution(id);
      await onRefresh();
      await loadDetail(id);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Cancel request failed');
    } finally {
      setActing(false);
    }
  };

  const filtered = executions.filter((e) => {
    if (filter && e.status !== filter) return false;
    if (!search.trim()) return true;
    return `${e.workflowName} ${e.id} ${e.llmProvider || ''} ${e.llmModel || ''}`
      .toLowerCase()
      .includes(search.toLowerCase());
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">Executions</h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            Read formatted AI reports, inspect step timelines, tool calls, token usage, retries, and approval gates.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative">
            <Search className="h-3.5 w-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              className="w-full sm:w-52 rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 pl-9 pr-3 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              placeholder="Search executions..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <select
            className="input-field sm:w-44 text-xs"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="">All statuses</option>
            <option value="COMPLETED">Completed</option>
            <option value="COMPLETED_MOCK">Mock Run</option>
            <option value="AWAITING_APPROVAL">Awaiting Approval</option>
            <option value="RUNNING">Running</option>
            <option value="FAILED">Failed</option>
            <option value="CANCELLED">Cancelled</option>
          </select>
        </div>
      </div>

      {actionError && (
        <div className="rounded border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span>{actionError}</span>
          <button onClick={() => setActionError(null)} className="p-0.5"><X className="h-3.5 w-3.5" /></button>
        </div>
      )}

      {executions.length === 0 ? (
        <EmptyState
          icon={Activity}
          title="No executions yet"
          description="Run any workflow from the Overview or Workflows page to inspect its formatted output and execution timeline."
        />
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          {/* Execution List */}
          <div className="xl:col-span-4 space-y-1.5 max-h-[78vh] overflow-y-auto pr-1">
            {filtered.map((exec) => {
              const active = exec.id === selectedExecutionId;
              return (
                <button
                  key={exec.id}
                  onClick={() => onSelectExecution(exec.id)}
                  className={`w-full text-left p-3 rounded-md border transition-colors ${
                    active
                      ? 'border-blue-500 bg-blue-50/40 dark:bg-blue-950/20'
                      : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-zinc-400 dark:hover:border-zinc-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-zinc-900 dark:text-zinc-100 truncate">
                      {exec.workflowName}
                    </span>
                    <StatusBadge status={exec.status} />
                  </div>
                  <div className="flex items-center justify-between mt-1.5 text-[11px] font-mono text-zinc-500">
                    <span>{exec.totalDurationMs} ms &middot; {exec.totalTokens} tok</span>
                    <span>{new Date(exec.startedAt).toLocaleTimeString()}</span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Detail Pane */}
          <div className="xl:col-span-8 space-y-4 min-w-0">
            {detail && (
              <>
                {/* Execution Header */}
                <div className="panel p-4">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                          {detail.execution.workflowName}
                        </h3>
                        <StatusBadge status={detail.execution.status} />
                      </div>
                      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono text-zinc-500">
                        <span>ID: {detail.execution.id.slice(0, 8)}</span>
                        <span>Provider: {detail.execution.llmProvider || '-'}</span>
                        {detail.execution.llmModel && <span>Model: {detail.execution.llmModel}</span>}
                        <span>Duration: {detail.execution.totalDurationMs} ms</span>
                        <span>Tokens: {detail.execution.totalTokens.toLocaleString()}</span>
                        <span>By: {detail.execution.triggeredBy}</span>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={exportExecutionJson}
                        className="btn-secondary text-xs px-2.5 py-1"
                        title="Export full execution JSON"
                      >
                        <Download className="h-3.5 w-3.5" /> JSON
                      </button>
                      {executions.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            setCompareOpen(true);
                            const other = executions.find((e) => e.id !== detail.execution.id);
                            if (other) loadCompare(other.id);
                          }}
                          className="btn-secondary text-xs px-2.5 py-1"
                        >
                          <GitCompare className="h-3.5 w-3.5" /> Compare
                        </button>
                      )}
                      {(detail.execution.status === 'COMPLETED' ||
                        detail.execution.status === 'COMPLETED_MOCK' ||
                        detail.execution.status === 'FAILED' ||
                        detail.execution.status === 'CANCELLED') && (
                        <button
                          disabled={acting}
                          onClick={() => handleRerun(detail.execution.id)}
                          className="btn-secondary text-xs px-2.5 py-1"
                        >
                          <RotateCcw className="h-3.5 w-3.5" /> {acting ? 'Running...' : 'Re-run'}
                        </button>
                      )}
                      {(detail.execution.status === 'RUNNING' ||
                        detail.execution.status === 'AWAITING_APPROVAL' ||
                        detail.execution.status === 'PENDING') && (
                        <button
                          disabled={acting}
                          onClick={() => handleCancel(detail.execution.id)}
                          className="btn-danger text-xs px-2.5 py-1"
                        >
                          <StopCircle className="h-3.5 w-3.5" /> Cancel
                        </button>
                      )}
                    </div>
                  </div>
                  {detail.execution.status === 'COMPLETED_MOCK' && (
                    <div className="mt-3 rounded border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                      <strong>Mock Execution:</strong> Tool steps executed against real APIs, but AI steps used the mock provider because no real <code className="font-mono">LLM_API_KEY</code> was configured. Add your key in <strong>Settings</strong> and click <strong>Re-run</strong> for genuine analysis.
                    </div>
                  )}
                  {detail.execution.errorMessage && (
                    <div className="mt-3 rounded border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300 font-mono break-words">
                      {detail.execution.errorMessage}
                    </div>
                  )}
                </div>

                {/* Human Approval Gate */}
                {detail.approvals.filter((a) => a.status === 'PENDING').map((a) => (
                  <div key={a.id} className="rounded-md border border-amber-500/50 bg-amber-500/10 p-4 space-y-3">
                    <div>
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                        Human Approval Required &middot; {a.stepName}
                      </h4>
                      <p className="text-xs text-amber-900 dark:text-amber-100 mt-1">{a.actionSummary}</p>
                    </div>
                    {a.payloadJson && (
                      <div>
                        <div className="text-[10px] uppercase tracking-wider text-amber-700/80 dark:text-amber-300/80 mb-1">
                          Action Payload Preview
                        </div>
                        <pre className="code-block max-h-36 bg-white/70 dark:bg-zinc-950/80 border-amber-500/30">
                          {pretty(a.payloadJson)}
                        </pre>
                      </div>
                    )}
                    <input
                      className="input-field text-xs"
                      placeholder="Optional operator review note..."
                      value={decisionNote}
                      onChange={(e) => setDecisionNote(e.target.value)}
                    />
                    <div className="flex items-center gap-2">
                      <button
                        disabled={acting}
                        onClick={() => handleDecision(a.id, true)}
                        className="btn-primary text-xs bg-emerald-600 hover:bg-emerald-700"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Approve &amp; Resume
                      </button>
                      <button
                        disabled={acting}
                        onClick={() => handleDecision(a.id, false)}
                        className="btn-danger text-xs"
                      >
                        <XCircle className="h-3.5 w-3.5" /> Reject &amp; Halt
                      </button>
                    </div>
                  </div>
                ))}

                {/* AI Output Viewer (Formatted Markdown Report + Actions) */}
                {primaryReport ? (
                  <AiOutputViewer
                    report={primaryReport}
                    status={detail.execution.status}
                    executionId={detail.execution.id}
                  />
                ) : (
                  detail.execution.status !== 'AWAITING_APPROVAL' && (
                    <div className="panel px-5 py-6 flex items-center gap-3 text-xs text-zinc-500">
                      <FileText className="h-4 w-4 shrink-0 text-zinc-400" />
                      <span>
                        {detail.execution.status === 'FAILED'
                          ? 'No AI report was generated because the execution failed. Inspect the failing step below for details.'
                          : 'No AI-generated text report was produced by this workflow. Inspect the step timeline and tool outputs below.'}
                      </span>
                    </div>
                  )
                )}

                {/* Execution Timeline */}
                <div className="panel overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-zinc-200 dark:border-zinc-800">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                      <Clock className="h-3.5 w-3.5" /> Step Execution Timeline ({detail.steps.length})
                    </h4>
                  </div>
                  <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
                    {detail.steps.map((s) => {
                      const isOpen = expandedStep === s.id;
                      const aiText = extractStepAiText(s);
                      const showRaw = Boolean(stepRawMode[s.id]);
                      return (
                        <div key={s.id}>
                          <button
                            onClick={() => setExpandedStep(isOpen ? null : s.id)}
                            className="w-full px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-zinc-50 dark:hover:bg-zinc-800/40 text-left transition-colors"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              {isOpen ? (
                                <ChevronDown className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
                              )}
                              <span className="font-mono text-[11px] text-zinc-400">#{s.stepOrder + 1}</span>
                              <span className="text-xs font-medium text-zinc-900 dark:text-zinc-100 truncate">
                                {s.stepName}
                              </span>
                              <span className="font-mono text-[10px] text-zinc-500 hidden sm:inline">
                                {s.stepType}
                              </span>
                            </div>
                            <div className="flex items-center gap-3 shrink-0">
                              {s.attemptCount > 1 && (
                                <span className="font-mono text-[10px] text-amber-500">attempts: {s.attemptCount}</span>
                              )}
                              <span className="font-mono text-[11px] text-zinc-500">{s.durationMs} ms</span>
                              {s.tokensUsed > 0 && (
                                <span className="font-mono text-[11px] text-zinc-500">{s.tokensUsed} tok</span>
                              )}
                              <StatusBadge status={s.status} />
                            </div>
                          </button>
                          {isOpen && (
                            <div className="px-4 pb-4 pt-2 bg-zinc-50/60 dark:bg-zinc-950/60 space-y-3">
                              {s.errorMessage && (
                                <div className="text-xs font-mono text-red-600 dark:text-red-400 break-words">
                                  {s.errorMessage}
                                </div>
                              )}
                              {s.outputJson && (
                                <div>
                                  <div className="flex items-center justify-between mb-1.5">
                                    <span className="text-[10px] uppercase tracking-wider text-zinc-500">
                                      {aiText && !showRaw ? 'Formatted Output' : 'Output (JSON)'}
                                    </span>
                                    {aiText && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setStepRawMode((prev) => ({ ...prev, [s.id]: !prev[s.id] }))
                                        }
                                        className="inline-flex items-center gap-1 text-[10px] font-mono text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
                                      >
                                        <Code2 className="h-3 w-3" />
                                        {showRaw ? 'View formatted' : 'View raw JSON'}
                                      </button>
                                    )}
                                  </div>
                                  {aiText && !showRaw ? (
                                    <div className="rounded border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4 max-h-[52vh] overflow-y-auto">
                                      <MarkdownRenderer content={aiText} />
                                    </div>
                                  ) : (
                                    <pre className="code-block max-h-72">{pretty(s.outputJson)}</pre>
                                  )}
                                </div>
                              )}
                              {s.inputJson && (
                                <div>
                                  <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-1">Input</div>
                                  <pre className="code-block max-h-48">{pretty(s.inputJson)}</pre>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Tool Call Audit */}
                {detail.toolCalls.length > 0 && (
                  <div className="panel overflow-hidden">
                    <div className="px-4 py-2.5 border-b border-zinc-200 dark:border-zinc-800">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                        Tool Call Audit ({detail.toolCalls.length})
                      </h4>
                    </div>
                    <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
                      {detail.toolCalls.map((tc) => (
                        <details key={tc.id} className="group">
                          <summary className="px-4 py-2 flex items-center justify-between gap-2 text-xs cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-800/40">
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="font-mono text-zinc-900 dark:text-zinc-100">{tc.toolName}</span>
                              <span className="font-mono text-zinc-500">{tc.stepId}</span>
                              <span className="font-mono text-[10px] text-zinc-400">iter {tc.iteration}</span>
                            </div>
                            <div className="flex items-center gap-3 shrink-0">
                              <StatusBadge status={tc.status} />
                              <span className="font-mono text-zinc-500">{tc.durationMs} ms</span>
                            </div>
                          </summary>
                          <div className="px-4 pb-3 pt-1 bg-zinc-50/60 dark:bg-zinc-950/60 space-y-2">
                            {tc.errorMessage && (
                              <div className="text-xs font-mono text-red-600 dark:text-red-400">{tc.errorMessage}</div>
                            )}
                            {tc.argumentsJson && (
                              <div>
                                <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-1">Arguments</div>
                                <pre className="code-block max-h-36">{pretty(tc.argumentsJson)}</pre>
                              </div>
                            )}
                            {tc.resultJson && (
                              <div>
                                <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-1">Result</div>
                                <pre className="code-block max-h-60">{pretty(tc.resultJson)}</pre>
                              </div>
                            )}
                          </div>
                        </details>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Side-by-Side Execution Output Comparison Modal */}
      {compareOpen && detail && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="panel w-full max-w-6xl max-h-[88vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3 border-b border-zinc-200 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <GitCompare className="h-4 w-4 text-blue-500" />
                <h3 className="text-sm font-semibold">Compare AI Outputs</h3>
              </div>
              <div className="flex items-center gap-2">
                <select
                  className="input-field text-xs sm:w-72"
                  value={compareId}
                  onChange={(e) => loadCompare(e.target.value)}
                >
                  {executions
                    .filter((e) => e.id !== detail.execution.id)
                    .map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.workflowName} ({e.status}, {e.totalDurationMs}ms)
                      </option>
                    ))}
                </select>
                <button onClick={() => setCompareOpen(false)} className="btn-secondary px-2 py-1">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-zinc-200 dark:divide-zinc-800 overflow-y-auto flex-1">
              <div className="p-4 space-y-2 min-w-0">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-zinc-200 dark:border-zinc-800">
                  <span className="text-xs font-semibold truncate">A: {detail.execution.workflowName}</span>
                  <StatusBadge status={detail.execution.status} />
                </div>
                <div className="text-[11px] font-mono text-zinc-500">
                  {detail.execution.llmProvider || '-'} &middot; {detail.execution.llmModel || '-'} &middot; {detail.execution.totalDurationMs} ms &middot; {detail.execution.totalTokens} tok
                </div>
                <div className="pt-2">
                  {primaryReport ? (
                    <MarkdownRenderer content={primaryReport.markdown} />
                  ) : (
                    <p className="text-xs text-zinc-500">No AI report output.</p>
                  )}
                </div>
              </div>
              <div className="p-4 space-y-2 min-w-0">
                {compareDetail ? (
                  <>
                    <div className="flex items-center justify-between gap-2 pb-2 border-b border-zinc-200 dark:border-zinc-800">
                      <span className="text-xs font-semibold truncate">B: {compareDetail.execution.workflowName}</span>
                      <StatusBadge status={compareDetail.execution.status} />
                    </div>
                    <div className="text-[11px] font-mono text-zinc-500">
                      {compareDetail.execution.llmProvider || '-'} &middot; {compareDetail.execution.llmModel || '-'} &middot; {compareDetail.execution.totalDurationMs} ms &middot; {compareDetail.execution.totalTokens} tok
                    </div>
                    <div className="pt-2">
                      {compareReport ? (
                        <MarkdownRenderer content={compareReport.markdown} />
                      ) : (
                        <p className="text-xs text-zinc-500">No AI report output.</p>
                      )}
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-zinc-500">Select an execution to compare.</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

function pretty(json: string): string {
  try {
    return JSON.stringify(JSON.parse(json), null, 2);
  } catch {
    return json;
  }
}
