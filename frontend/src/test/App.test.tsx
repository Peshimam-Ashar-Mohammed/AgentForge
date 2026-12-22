import { fireEvent, render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { StatusBadge } from '../components/StatusBadge';
import { WorkflowBuilder } from '../components/WorkflowBuilder';
import { OverviewPage } from '../pages/OverviewPage';
import { ToolsPage } from '../pages/ToolsPage';
import type { OverviewData, ToolDefinition } from '../types';

const mockTools: ToolDefinition[] = [
  {
    name: 'calculator',
    description: 'Safe math parser',
    category: 'utility',
    sensitive: false,
    safetyNote: 'No eval',
    inputSchema: [
      { name: 'expression', type: 'string', description: 'Math expression', required: true },
    ],
  },
  {
    name: 'workflow_log',
    description: 'Structured logging',
    category: 'observability',
    sensitive: false,
    safetyNote: 'No filesystem access',
    inputSchema: [
      { name: 'message', type: 'string', description: 'Log message', required: true },
    ],
  },
];

describe('AgentForge UI Components', () => {
  it('renders StatusBadge with normalized text', () => {
    render(<StatusBadge status="AWAITING_APPROVAL" />);
    expect(screen.getByText('AWAITING APPROVAL')).toBeInTheDocument();
  });

  it('renders COMPLETED_MOCK distinctly as MOCK RUN', () => {
    render(<StatusBadge status="COMPLETED_MOCK" />);
    expect(screen.getByText('MOCK RUN')).toBeInTheDocument();
  });

  it('renders OverviewPage metrics and pending approval banner', () => {
    const sample: OverviewData = {
      workflowCount: 3,
      agentCount: 2,
      toolCount: 6,
      executionCount: 4,
      completedExecutions: 3,
      failedExecutions: 0,
      runningExecutions: 0,
      pendingApprovals: 1,
      totalTokensUsed: 1450,
      avgDurationMs: 420,
      activeLlmProvider: 'mock',
      activeLlmModel: 'agentforge-mock-v1',
      demoWorkflowId: 'demo-id',
      recentExecutions: [],
    };
    render(
      <OverviewPage
        data={sample}
        loading={false}
        onNavigate={vi.fn()}
        onRunDemo={vi.fn()}
        runningDemo={false}
      />
    );
    expect(screen.getByText('Overview')).toBeInTheDocument();
    expect(screen.getByText('Run GitHub Demo')).toBeInTheDocument();
    expect(screen.getByText(/paused awaiting human approval/i)).toBeInTheDocument();
    expect(screen.getByText('1,450')).toBeInTheDocument();
  });

  it('WorkflowBuilder adds a Condition Branch step and shows branch controls', () => {
    render(
      <WorkflowBuilder
        workflow={null}
        tools={mockTools}
        agents={[]}
        onSave={vi.fn()}
        onRun={vi.fn()}
        onClose={vi.fn()}
      />
    );
    expect(screen.getByText(/Sequential Pipeline \(1 steps\)/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Condition Branch/i }));
    expect(screen.getByText(/Sequential Pipeline \(2 steps\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Condition Expression/i)).toBeInTheDocument();
    expect(screen.getByText(/On True/i)).toBeInTheDocument();
    expect(screen.getByText(/On False/i)).toBeInTheDocument();
  });

  it('ToolsPage displays tool registry and switches input schema', () => {
    render(<ToolsPage tools={mockTools} />);
    expect(screen.getByText('Tool Registry')).toBeInTheDocument();
    expect(screen.getByText('expression')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /workflow_log/i }));
    expect(screen.getByText('message')).toBeInTheDocument();
  });
});
