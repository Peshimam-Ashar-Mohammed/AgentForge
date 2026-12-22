import type { ExecutionDetail, ExecutionStep } from '../types';

export interface ExtractedReport {
  title: string;
  markdown: string;
  sourceKind: 'structured_report' | 'agent_task' | 'llm_prompt' | 'plain_text';
  stepName?: string;
  provider?: string;
  model?: string;
  tokens?: number;
  durationMs?: number;
  rawPayload: unknown;
  metrics?: Record<string, unknown>;
  techStack?: string[];
  dataSource?: string;
}

const INTERNAL_KEYS = new Set([
  'trace',
  'mockMode',
  'iterations',
  'stopReason',
  'contextStepIds',
  'allowedTools',
  'maxSteps',
  'tokenBudget',
  'validated',
  'provider',
  'model',
  'tokens',
  'agentName',
]);

function safeParseJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed || (!trimmed.startsWith('{') && !trimmed.startsWith('['))) {
    return value;
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}

/**
 * Safely extracts readable text/Markdown from an arbitrary step/execution output object
 * without leaking internal metadata or tool traces into the report body.
 */
export function extractTextFromOutput(raw: unknown): string | null {
  const parsed = safeParseJson(raw);
  if (parsed === null || parsed === undefined) return null;
  if (typeof parsed === 'string') {
    const s = parsed.trim();
    return s.length > 0 ? parsed : null;
  }
  if (typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }

  const obj = parsed as Record<string, unknown>;

  // Priority keys for LLM / Agent outputs (handles nested JSON strings recursively)
  for (const key of ['response', 'answer', 'output', 'content', 'summary', 'executiveSummary', 'text']) {
    const candidate = obj[key];
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      const maybeNested = safeParseJson(candidate);
      if (maybeNested && typeof maybeNested === 'object' && !Array.isArray(maybeNested)) {
        const nestedText = extractTextFromOutput(maybeNested);
        if (nestedText) return nestedText;
      }
      return candidate;
    }
    if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
      const nestedText = extractTextFromOutput(candidate);
      if (nestedText) return nestedText;
    }
  }

  // If object is a structured report with title/findings/recommendations
  if (obj.report && typeof obj.report === 'object') {
    return formatStructuredReportMarkdown(obj.report as Record<string, unknown>);
  }
  if (obj.executiveSummary || obj.keyFindings || obj.recommendations) {
    return formatStructuredReportMarkdown(obj);
  }

  // Avoid rendering purely internal metadata as a report
  const meaningfulKeys = Object.keys(obj).filter((k) => !INTERNAL_KEYS.has(k));
  if (meaningfulKeys.length === 0) return null;

  return null;
}

export function formatStructuredReportMarkdown(report: Record<string, unknown>): string {
  const lines: string[] = [];
  if (report.title) {
    lines.push(`# ${String(report.title)}`, '');
  }
  if (report.executiveSummary) {
    lines.push('## Executive Summary', '', String(report.executiveSummary), '');
  }
  if (report.repository && typeof report.repository === 'object') {
    const repo = report.repository as Record<string, unknown>;
    const repoMeta = Object.entries(repo)
      .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '')
      .map(([k, v]) => `- **${k}:** ${String(v)}`);
    if (repoMeta.length > 0) {
      lines.push('## Repository', '', ...repoMeta, '');
    }
  }
  if (report.metrics && typeof report.metrics === 'object') {
    const entries = Object.entries(report.metrics as Record<string, unknown>);
    if (entries.length > 0) {
      lines.push('## Metrics', '', '| Metric | Value |', '| --- | --- |');
      for (const [k, v] of entries) {
        const label = k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
        lines.push(`| ${label} | ${typeof v === 'number' ? v.toLocaleString() : String(v)} |`);
      }
      lines.push('');
    }
  }
  if (Array.isArray(report.techStack) && report.techStack.length > 0) {
    lines.push('## Detected Tech Stack', '', (report.techStack as unknown[]).map((t) => `- \`${String(t)}\``).join('\n'), '');
  }
  if (Array.isArray(report.keyFindings) && report.keyFindings.length > 0) {
    lines.push('## Key Findings', '');
    for (const item of report.keyFindings as unknown[]) {
      lines.push(`- ${typeof item === 'object' ? formatInlineItem(item) : String(item)}`);
    }
    lines.push('');
  }
  if (Array.isArray(report.recommendations) && report.recommendations.length > 0) {
    lines.push('## Recommendations', '');
    (report.recommendations as unknown[]).forEach((item, i) => {
      lines.push(`${i + 1}. ${typeof item === 'object' ? formatInlineItem(item) : String(item)}`);
    });
    lines.push('');
  }
  return lines.join('\n').trim();
}

function formatInlineItem(item: unknown): string {
  if (!item || typeof item !== 'object') return String(item ?? '');
  const obj = item as Record<string, unknown>;
  const title = obj.title || obj.area || obj.category || obj.file;
  const detail = obj.description || obj.detail || obj.finding || obj.recommendation || obj.summary;
  if (title && detail) return `**${String(title)}:** ${String(detail)}`;
  return Object.entries(obj)
    .map(([k, v]) => `**${k}:** ${typeof v === 'string' ? v : JSON.stringify(v)}`)
    .join(' — ');
}

function deriveTitleFromMarkdown(md: string, fallback: string): string {
  const match = md.match(/^#\s+(.+)$/m);
  return match ? match[1].trim() : fallback;
}

export function extractStepAiText(step: ExecutionStep): string | null {
  if (step.stepType !== 'LLM_PROMPT' && step.stepType !== 'AGENT_TASK' && step.stepType !== 'REPORT_GENERATOR') {
    return null;
  }
  if (!step.outputJson) return null;
  return extractTextFromOutput(safeParseJson(step.outputJson));
}

export function extractPrimaryReport(detail: ExecutionDetail): ExtractedReport | null {
  const exec = detail.execution;
  // Never fabricate output when an execution failed
  if (exec.status === 'FAILED' && !detail.report) {
    const partialAiStep = [...detail.steps]
      .reverse()
      .find((s) => s.status === 'COMPLETED' && (s.stepType === 'AGENT_TASK' || s.stepType === 'LLM_PROMPT') && s.outputJson);
    if (!partialAiStep) return null;
  }

  // 1. Structured report from REPORT_GENERATOR
  if (detail.report && typeof detail.report === 'object') {
    const rep = detail.report;
    const md = formatStructuredReportMarkdown(rep);
    if (md) {
      return {
        title: String(rep.title || `${exec.workflowName} — Report`),
        markdown: md,
        sourceKind: 'structured_report',
        provider: String(rep.provider || exec.llmProvider || '-'),
        model: String(rep.model || exec.llmModel || ''),
        tokens: exec.totalTokens,
        durationMs: exec.totalDurationMs,
        rawPayload: rep,
        metrics: rep.metrics && typeof rep.metrics === 'object' ? (rep.metrics as Record<string, unknown>) : undefined,
        techStack: Array.isArray(rep.techStack) ? (rep.techStack as unknown[]).map(String) : undefined,
        dataSource: rep.dataSource ? String(rep.dataSource) : undefined,
      };
    }
  }

  // 2. Latest completed AGENT_TASK or LLM_PROMPT step
  const aiSteps = [...detail.steps]
    .filter((s) => s.status === 'COMPLETED' && (s.stepType === 'AGENT_TASK' || s.stepType === 'LLM_PROMPT') && s.outputJson)
    .reverse();

  for (const step of aiSteps) {
    const parsed = safeParseJson(step.outputJson) as Record<string, unknown> | null;
    const text = extractTextFromOutput(parsed);
    if (text) {
      return {
        title: deriveTitleFromMarkdown(text, `${exec.workflowName} — ${step.stepName}`),
        markdown: text,
        sourceKind: step.stepType === 'AGENT_TASK' ? 'agent_task' : 'llm_prompt',
        stepName: step.stepName,
        provider: String(parsed?.provider || exec.llmProvider || '-'),
        model: String(parsed?.model || exec.llmModel || ''),
        tokens: typeof parsed?.tokens === 'number' ? parsed.tokens : step.tokensUsed || exec.totalTokens,
        durationMs: step.durationMs || exec.totalDurationMs,
        rawPayload: parsed ?? step.outputJson,
      };
    }
  }

  // 3. Fallback: inspect top-level execution output safely
  const fallbackText = extractTextFromOutput(detail.output);
  if (fallbackText) {
    return {
      title: deriveTitleFromMarkdown(fallbackText, exec.workflowName),
      markdown: fallbackText,
      sourceKind: 'plain_text',
      provider: exec.llmProvider || '-',
      model: exec.llmModel || '',
      tokens: exec.totalTokens,
      durationMs: exec.totalDurationMs,
      rawPayload: detail.output,
    };
  }

  return null;
}

/** Converts Markdown cleanly to readable plain text for .txt download */
export function markdownToPlainText(md: string): string {
  return md
    .replace(/```[a-zA-Z0-9_-]*\n([\s\S]*?)```/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/^>\s?/gm, '')
    .trim();
}
