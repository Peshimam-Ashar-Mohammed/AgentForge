import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AiOutputViewer } from '../components/AiOutputViewer';
import {
  extractPrimaryReport,
  extractTextFromOutput,
  markdownToPlainText,
} from '../utils/outputExtractor';
import type { ExecutionDetail } from '../types';

function makeDetail(overrides: Partial<ExecutionDetail> = {}): ExecutionDetail {
  return {
    execution: {
      id: 'exec-12345678',
      workflowId: 'wf-1',
      workflowName: 'Filza Audit',
      status: 'COMPLETED',
      currentStepIndex: 0,
      totalTokens: 420,
      totalDurationMs: 1250,
      cancelRequested: false,
      triggeredBy: 'admin@agentforge.local',
      llmProvider: 'openai-compatible',
      llmModel: 'llama-3.1-8b-instant',
      startedAt: '2026-12-22T10:00:00Z',
      finishedAt: '2026-12-22T10:00:01Z',
    },
    input: {},
    output: null,
    report: null,
    steps: [],
    toolCalls: [],
    approvals: [],
    ...overrides,
  };
}

describe('AI Output Viewer & Extractor', () => {
  it('renders Agent Task output without leaking internal tool trace', () => {
    const detail = makeDetail({
      steps: [
        {
          id: 's1',
          executionId: 'exec-12345678',
          stepId: 'agent_audit',
          stepName: 'Agent Review',
          stepType: 'AGENT_TASK',
          stepOrder: 0,
          status: 'COMPLETED',
          attemptCount: 1,
          maxRetries: 0,
          durationMs: 800,
          tokensUsed: 320,
          outputJson: JSON.stringify({
            answer: '# Architecture Audit\n\nFound `Interpreter.java` with recursive descent.\n\n- Clean AST\n- Needs unit tests',
            trace: [{ iteration: 1, secretInternalTrace: 'SHOULD_NOT_APPEAR_IN_BODY' }],
            iterations: 2,
          }),
        },
      ],
    });

    const extracted = extractPrimaryReport(detail)!;
    expect(extracted).not.toBeNull();
    expect(extracted.title).toBe('Architecture Audit');
    expect(extracted.markdown).not.toContain('SHOULD_NOT_APPEAR_IN_BODY');

    render(<AiOutputViewer report={extracted} status="COMPLETED" executionId={detail.execution.id} />);
    expect(screen.getByText('Agent Task Output')).toBeInTheDocument();
    expect(screen.getByText('Interpreter.java')).toBeInTheDocument();
    expect(screen.getByText('Clean AST')).toBeInTheDocument();
    expect(screen.queryByText(/SHOULD_NOT_APPEAR_IN_BODY/)).not.toBeInTheDocument();
  });

  it('renders LLM Prompt Markdown tables, code blocks, lists, and supports Raw JSON + Collapse', () => {
    const longMd = [
      '# Deep Engineering Report',
      '',
      'Summary paragraph with **bold** and `inline()`.',
      '',
      '| File | Role |',
      '| --- | --- |',
      '| Main.java | Entrypoint |',
      '| Value.java | Runtime value |',
      '',
      '```java',
      'public class Main { public static void main(String[] args) {} }',
      '```',
      '',
      '1. Add parser tests',
      '2. Improve error messages',
      '',
      ...Array.from({ length: 12 }, (_, i) => `Detailed observation line ${i + 1}.`),
    ].join('\n');

    const detail = makeDetail({
      steps: [
        {
          id: 's1',
          executionId: 'exec-12345678',
          stepId: 'prompt_1',
          stepName: 'Summarize',
          stepType: 'LLM_PROMPT',
          stepOrder: 0,
          status: 'COMPLETED',
          attemptCount: 1,
          maxRetries: 0,
          durationMs: 450,
          tokensUsed: 500,
          outputJson: JSON.stringify({ response: longMd, provider: 'openai-compatible', model: 'llama-3.1-8b-instant', tokens: 500 }),
        },
      ],
    });

    const extracted = extractPrimaryReport(detail)!;
    expect(extracted.markdown).toContain('Detailed observation line 12.');

    render(<AiOutputViewer report={extracted} status="COMPLETED" executionId={detail.execution.id} />);
    expect(screen.getByText('Main.java')).toBeInTheDocument();
    expect(screen.getByText('Runtime value')).toBeInTheDocument();
    expect(screen.getByText(/public class Main/)).toBeInTheDocument();
    expect(screen.getByText(/Detailed observation line 12\./)).toBeInTheDocument();

    // Toggle Raw JSON
    fireEvent.click(screen.getByRole('button', { name: /Raw JSON/i }));
    expect(screen.getByText(/"provider": "openai-compatible"/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Formatted/i }));

    // Toggle Collapse / Expand
    fireEvent.click(screen.getByRole('button', { name: /Collapse/i }));
    expect(screen.getByText(/Report collapsed/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Expand/i }));
    expect(screen.getByText('Add parser tests')).toBeInTheDocument();
  });

  it('handles nested JSON responses, copy action, and plain-text conversion', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    const nested = extractTextFromOutput({ response: JSON.stringify({ answer: 'Nested final answer.' }) });
    expect(nested).toBe('Nested final answer.');
    expect(markdownToPlainText('# Title\n\n**Bold** and `code`')).toBe('Title\n\nBold and code');

    const extracted = extractPrimaryReport(
      makeDetail({
        output: { output: 'Ready to copy.' },
      })
    )!;
    render(<AiOutputViewer report={extracted} status="COMPLETED" executionId="exec-copy" />);
    fireEvent.click(screen.getByRole('button', { name: /^Copy$/i }));
    expect(await screen.findByText('Copied')).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith('Ready to copy.');
    expect(screen.getByRole('button', { name: /\.md/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /\.txt/i })).toBeInTheDocument();
  });

  it('never fabricates a report for failed executions without completed AI output', () => {
    const failed = makeDetail({
      execution: {
        ...makeDetail().execution,
        status: 'FAILED',
        errorMessage: 'HTTP 401',
      },
      steps: [],
      report: null,
    });
    expect(extractPrimaryReport(failed)).toBeNull();
  });
});
