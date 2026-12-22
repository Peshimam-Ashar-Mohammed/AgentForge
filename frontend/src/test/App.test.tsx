import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { StatusBadge } from '../components/StatusBadge';
import { OverviewPage } from '../pages/OverviewPage';
import type { OverviewData } from '../types';

describe('AgentForge UI Components', () => {
  it('renders StatusBadge with normalized text', () => {
    render(<StatusBadge status="AWAITING_APPROVAL" />);
    expect(screen.getByText('AWAITING APPROVAL')).toBeInTheDocument();
  });

  it('renders OverviewPage metrics and pending approval banner', () => {
    const sample: OverviewData = {
      workflowCount: 2,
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
});
