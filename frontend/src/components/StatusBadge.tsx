import React from 'react';

const STYLES: Record<string, string> = {
  COMPLETED: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25',
  COMPLETED_MOCK: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30',
  SUCCESS: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25',
  ACTIVE: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25',
  APPROVED: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25',
  RUNNING: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/25',
  PENDING: 'bg-zinc-500/10 text-zinc-600 dark:text-zinc-400 border-zinc-500/25',
  DRAFT: 'bg-zinc-500/10 text-zinc-600 dark:text-zinc-400 border-zinc-500/25',
  SKIPPED: 'bg-zinc-500/10 text-zinc-500 dark:text-zinc-500 border-zinc-500/20',
  AWAITING_APPROVAL: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30',
  FAILED: 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/25',
  ERROR: 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/25',
  REJECTED: 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/25',
  CANCELLED: 'bg-zinc-500/10 text-zinc-500 dark:text-zinc-400 border-zinc-500/25',
  ARCHIVED: 'bg-zinc-500/10 text-zinc-500 border-zinc-500/20',
};

const LABELS: Record<string, string> = {
  COMPLETED_MOCK: 'MOCK RUN',
};

export const StatusBadge: React.FC<{ status: string }> = ({ status }) => {
  const key = status.toUpperCase();
  const cls = STYLES[key] || STYLES.PENDING;
  const label = LABELS[key] || key.replace('_', ' ');
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-medium font-mono tracking-tight ${cls}`}>
      {label}
    </span>
  );
};
