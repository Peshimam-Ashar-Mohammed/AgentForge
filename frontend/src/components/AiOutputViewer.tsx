import React, { useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  FileText,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import { MarkdownRenderer } from './MarkdownRenderer';
import { StatusBadge } from './StatusBadge';
import { markdownToPlainText, type ExtractedReport } from '../utils/outputExtractor';

export const AiOutputViewer: React.FC<{
  report: ExtractedReport;
  status: string;
  executionId: string;
}> = ({ report, status, executionId }) => {
  const [expanded, setExpanded] = useState(true);
  const [showRawJson, setShowRawJson] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      const text = showRawJson ? JSON.stringify(report.rawPayload, null, 2) : report.markdown;
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  const downloadFile = (content: string, ext: 'md' | 'txt', mime: string) => {
    const slug = report.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'report';
    const blob = new Blob([content], { type: `${mime};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}-${executionId.slice(0, 8)}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const kindLabel =
    report.sourceKind === 'structured_report'
      ? 'Structured Report'
      : report.sourceKind === 'agent_task'
      ? 'Agent Task Output'
      : report.sourceKind === 'llm_prompt'
      ? 'LLM Prompt Output'
      : 'Execution Output';

  return (
    <div className="panel overflow-hidden">
      {/* Header & Actions */}
      <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/80 space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <FileText className="h-4 w-4 text-blue-500 shrink-0" />
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
              {report.title}
            </h3>
            <StatusBadge status={status} />
            <span className="px-1.5 py-0.5 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-mono text-[10px] text-zinc-500">
              {kindLabel}
            </span>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap shrink-0">
            <button
              type="button"
              onClick={handleCopy}
              className="btn-secondary px-2 py-1 text-[11px]"
              title="Copy report"
            >
              {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
            <button
              type="button"
              onClick={() => downloadFile(report.markdown, 'md', 'text/markdown')}
              className="btn-secondary px-2 py-1 text-[11px]"
              title="Download as Markdown"
            >
              <Download className="h-3 w-3" /> .md
            </button>
            <button
              type="button"
              onClick={() => downloadFile(markdownToPlainText(report.markdown), 'txt', 'text/plain')}
              className="btn-secondary px-2 py-1 text-[11px]"
              title="Download as plain text"
            >
              <Download className="h-3 w-3" /> .txt
            </button>
            <button
              type="button"
              onClick={() => setShowRawJson((v) => !v)}
              className={`btn-secondary px-2 py-1 text-[11px] ${
                showRawJson ? 'border-blue-500 text-blue-600 dark:text-blue-400' : ''
              }`}
              title="Toggle raw JSON"
            >
              <Code2 className="h-3 w-3" /> {showRawJson ? 'Formatted' : 'Raw JSON'}
            </button>
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="btn-secondary px-2 py-1 text-[11px]"
              title={expanded ? 'Collapse report' : 'Expand report'}
            >
              {expanded ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
              {expanded ? 'Collapse' : 'Expand'}
            </button>
          </div>
        </div>

        {/* Metadata bar */}
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono text-zinc-500">
          <span>Provider: {report.provider || '-'}</span>
          {report.model && <span>Model: {report.model}</span>}
          {report.dataSource && <span>Source: {report.dataSource}</span>}
          {typeof report.tokens === 'number' && <span>Tokens: {report.tokens.toLocaleString()}</span>}
          {typeof report.durationMs === 'number' && <span>Duration: {report.durationMs} ms</span>}
          {report.stepName && <span>Step: {report.stepName}</span>}
        </div>
      </div>

      {/* Content */}
      {expanded ? (
        <div className="p-5 max-h-[68vh] overflow-y-auto">
          {showRawJson ? (
            <pre className="code-block max-h-none whitespace-pre-wrap break-words">
              {JSON.stringify(report.rawPayload, null, 2)}
            </pre>
          ) : (
            <MarkdownRenderer content={report.markdown} />
          )}
        </div>
      ) : (
        <div className="px-4 py-2.5 text-[11px] text-zinc-500 font-mono">
          Report collapsed ({report.markdown.length.toLocaleString()} chars). Click Expand to read.
        </div>
      )}
    </div>
  );
};
