import React, { useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Download,
  FileText,
  RotateCcw,
  StopCircle,
  XCircle,
} from 'lucide-react';
import { api } from '../api';
import type { ExecutionDetail, WorkflowExecution } from '../types';
import { StatusBadge } from '../components/StatusBadge';
import { EmptyState } from '../components/EmptyState';

export const ExecutionsPage: React.FC<{
  executions: WorkflowExecution[];
  selectedExecutionId: string | null;
  onSelectExecution: (id: string | null) => void;
  onRefresh: () => Promise<void>;
}> = ({ executions, selectedExecutionId, onSelectExecution, onRefresh }) => {
  const [filter, setFilter] = useState<string>('');
  const [detail, setDetail] = useState<ExecutionDetail | null>(null);
  const [expandedStep, setExpandedStep] = useState<string | null>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [acting, setActing] = useState(false);
  const [copiedReport, setCopiedReport] = useState(false);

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

  // Live poll while an execution is actively running/pending
  useEffect(() => {
    const hasActive = executions.some((e) => e.status === 'RUNNING' || e.status === 'PENDING');
    if (!hasActive) return;
    const timer = setInterval(async () => {
      await onRefresh();
      if (selectedExecutionId) await loadDetail(selectedExecutionId);
    }, 2000);
    return () => clearInterval(timer);
  }, [executions, selectedExecutionId, onRefresh]);

  const handleRerun = async (id: string) => {
    setActing(true);
    try {
      const fresh = await api.rerunExecution(id);
      await onRefresh();
      onSelectExecution(fresh.id);
      await loadDetail(fresh.id);
    } finally {
      setActing(false);
    }
  };

  const copyReportJson = async (report: Record<string, unknown>) => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
      setCopiedReport(true);
      setTimeout(() => setCopiedReport(false), 1800);
    } catch {
      // clipboard unavailable in restricted environments
    }
  };

  const downloadReportMarkdown = (report: Record<string, unknown>) => {
    const lines: string[] = [
      `# ${String(report.title || 'Project Report')}`,
      '',
      `**Provider:** ${String(report.provider || '-')} | **Source:** ${String(report.dataSource || '-')} | **Generated:** ${String(report.generatedAt || '')}`,
      '',
      '## Executive Summary',
      String(report.executiveSummary || ''),
      '',
    ];
    if (report.metrics && typeof report.metrics === 'object') {
      lines.push('## Metrics');
      for (const [k, v] of Object.entries(report.metrics as Record<string, unknown>)) {
        lines.push(`- **${k}:** ${String(v)}`);
      }
      lines.push('');
    }
    if (Array.isArray(report.techStack) && report.techStack.length > 0) {
      lines.push('## Tech Stack', (report.techStack as unknown[]).map(String).join(', '), '');
    }
    if (Array.isArray(report.keyFindings) && report.keyFindings.length > 0) {
      lines.push('## Key Findings', ...(report.keyFindings as unknown[]).map((f) => `- ${String(f)}`), '');
    }
    if (Array.isArray(report.recommendations) && report.recommendations.length > 0) {
      lines.push('## Recommendations', ...(report.recommendations as unknown[]).map((r) => `- ${String(r)}`), '');
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `agentforge-report-${detail?.execution.id.slice(0, 8) || 'export'}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDecision = async (approvalId: string, approved: boolean) => {
    setActing(true);
    try {
      await api.decideApproval(approvalId, approved, decisionNote, detail || undefined);
      setDecisionNote('');
      await onRefresh();
      if (selectedExecutionId) await loadDetail(selectedExecutionId);
    } finally {
      setActing(false);
    }
  };

  const handleCancel = async (id: string) => {
    setActing(true);
    try {
      await api.cancelExecution(id);
      await onRefresh();
      await loadDetail(id);
    } finally {
      setActing(false);
    }
  };

  const filtered = filter
    ? executions.filter((e) => e.status === filter)
    : executions;

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">Executions</h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            Inspect step timelines, tool calls, token usage, retry history, approval gates, and structured reports.
          </p>
        </div>
        <select
          className="input-field w-44 text-xs"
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

      {executions.length === 0 ? (
        <EmptyState
          icon={Activity}
          title="No executions yet"
          description="Run any workflow from the Overview or Workflows page to inspect its live execution history."
        />
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className="xl:col-span-4 space-y-1.5 max-h-[75vh] overflow-y-auto pr-1">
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

          <div className="xl:col-span-8 space-y-4">
            {detail && (
              <>
                <div className="panel p-4">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div>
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
                        <span>Tokens: {detail.execution.totalTokens}</span>
                        <span>By: {detail.execution.triggeredBy}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {(detail.execution.status === 'COMPLETED' || detail.execution.status === 'FAILED' || detail.execution.status === 'CANCELLED') && (
                        <button
                          disabled={acting}
                          onClick={() => handleRerun(detail.execution.id)}
                          className="btn-secondary text-xs px-2.5 py-1"
                        >
                          <RotateCcw className="h-3.5 w-3.5" /> Re-run
                        </button>
                      )}
                      {(detail.execution.status === 'RUNNING' || detail.execution.status === 'AWAITING_APPROVAL' || detail.execution.status === 'PENDING') && (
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
                      <strong>Mock Execution:</strong> Tool steps executed against real APIs, but AI steps used the mock provider because no real <code className="font-mono">LLM_API_KEY</code> was configured. Configure a real OpenAI-compatible provider secret and click <strong>Re-run</strong> for genuine analysis.
                    </div>
                  )}
                  {detail.execution.errorMessage && (
                    <div className="mt-3 rounded border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300 font-mono">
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

                {/* Structured Report Card */}
                {detail.report && (
                  <div className="panel p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 dark:border-zinc-800 pb-2.5">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                        <FileText className="h-3.5 w-3.5" /> Structured Project Report
                      </h4>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] text-zinc-500 hidden sm:inline">
                          {String(detail.report.provider || '-')} &middot; {String(detail.report.dataSource || '-')}
                        </span>
                        <button
                          onClick={() => copyReportJson(detail.report!)}
                          className="btn-secondary px-2 py-1 text-[11px]"
                        >
                          <Copy className="h-3 w-3" /> {copiedReport ? 'Copied' : 'JSON'}
                        </button>
                        <button
                          onClick={() => downloadReportMarkdown(detail.report!)}
                          className="btn-secondary px-2 py-1 text-[11px]"
                        >
                          <Download className="h-3 w-3" /> Markdown
                        </button>
                      </div>
                    </div>
                    <div>
                      <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                        {String(detail.report.title || 'Project Report')}
                      </h3>
                      <p className="text-xs text-zinc-600 dark:text-zinc-300 mt-1.5 leading-relaxed">
                        {String(detail.report.executiveSummary || '')}
                      </p>
                    </div>

                    {Boolean(detail.report.metrics && typeof detail.report.metrics === 'object') && (() => {
                      const entries = Object.entries(detail.report.metrics as Record<string, unknown>);
                      const numeric = entries.filter(([, v]) => typeof v === 'number');
                      const textMeta = entries.filter(([, v]) => typeof v !== 'number');
                      return (
                        <div className="space-y-2">
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                            {numeric.map(([k, v]) => (
                              <div key={k} className="panel-subtle p-2.5">
                                <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                                  {k.replace(/([A-Z])/g, ' $1')}
                                </div>
                                <div className="font-mono text-sm font-semibold text-zinc-900 dark:text-zinc-100 mt-0.5">
                                  {Number(v).toLocaleString()}
                                </div>
                              </div>
                            ))}
                          </div>
                          {textMeta.map(([k, v]) => (
                            <div key={k} className="panel-subtle px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                              <span className="text-[10px] uppercase tracking-wider text-zinc-500">
                                {k.replace(/([A-Z])/g, ' $1')}
                              </span>
                              <span className="font-mono text-zinc-900 dark:text-zinc-100 break-words">
                                {String(v)}
                              </span>
                            </div>
                          ))}
                        </div>
                      );
                    })()}

                    {Array.isArray(detail.report.techStack) && detail.report.techStack.length > 0 && (
                      <div>
                        <div className="text-[11px] font-medium text-zinc-500 mb-1.5">Detected Tech Stack</div>
                        <div className="flex flex-wrap gap-1.5">
                          {(detail.report.techStack as unknown[]).map((tech, i) => (
                            <span key={i} className="px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 font-mono text-[11px]">
                              {String(tech)}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                      {Array.isArray(detail.report.keyFindings) && (
                        <div>
                          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 mb-1.5">Key Findings</div>
                          <ul className="space-y-1 text-xs text-zinc-600 dark:text-zinc-300 list-disc pl-4">
                            {(detail.report.keyFindings as unknown[]).map((item, i) => (
                              <li key={i}>{String(item)}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {Array.isArray(detail.report.recommendations) && (
                        <div>
                          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 mb-1.5">Recommendations</div>
                          <ul className="space-y-1 text-xs text-zinc-600 dark:text-zinc-300 list-disc pl-4">
                            {(detail.report.recommendations as unknown[]).map((item, i) => (
                              <li key={i}>{String(item)}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  </div>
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
                      return (
                        <div key={s.id}>
                          <button
                            onClick={() => setExpandedStep(isOpen ? null : s.id)}
                            className="w-full px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-zinc-50 dark:hover:bg-zinc-800/40 text-left transition-colors"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              {isOpen ? <ChevronDown className="h-3.5 w-3.5 text-zinc-400" /> : <ChevronRight className="h-3.5 w-3.5 text-zinc-400" />}
                              <span className="font-mono text-[11px] text-zinc-400">#{s.stepOrder + 1}</span>
                              <span className="text-xs font-medium text-zinc-900 dark:text-zinc-100 truncate">{s.stepName}</span>
                              <span className="font-mono text-[10px] text-zinc-500 hidden sm:inline">{s.stepType}</span>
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
                            <div className="px-4 pb-3 pt-1 bg-zinc-50/60 dark:bg-zinc-950/60 space-y-2">
                              {s.errorMessage && (
                                <div className="text-xs font-mono text-red-600 dark:text-red-400">{s.errorMessage}</div>
                              )}
                              {s.inputJson && (
                                <div>
                                  <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-1">Input</div>
                                  <pre className="code-block max-h-40">{pretty(s.inputJson)}</pre>
                                </div>
                              )}
                              {s.outputJson && (
                                <div>
                                  <div className="text-[10px] uppercase tracking-wider text-zinc-500 mb-1">Output</div>
                                  <pre className="code-block max-h-56">{pretty(s.outputJson)}</pre>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Tool Call Log */}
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
                                <pre className="code-block max-h-56">{pretty(tc.resultJson)}</pre>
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
