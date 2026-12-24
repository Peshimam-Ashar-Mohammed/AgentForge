import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  GitBranch,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Settings,
  Sparkles,
  Sun,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import { api, getToken, setToken } from './api';
import type {
  AgentDto,
  AuditLogEntry,
  AuthUser,
  HealthPayload,
  NavSection,
  OverviewData,
  SettingsData,
  ToolDefinition,
  WorkflowDto,
  WorkflowExecution,
} from './types';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginPage } from './pages/LoginPage';
import { OverviewPage } from './pages/OverviewPage';
import { TaskStudioPage } from './pages/TaskStudioPage';
import { WorkflowsPage } from './pages/WorkflowsPage';
import { AgentsPage } from './pages/AgentsPage';
import { ToolsPage } from './pages/ToolsPage';
import { ExecutionsPage } from './pages/ExecutionsPage';
import { SettingsPage } from './pages/SettingsPage';

const NAV_ITEMS: { id: NavSection; label: string; icon: React.FC<{ className?: string }> }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'tasks', label: 'Task Studio', icon: Sparkles },
  { id: 'workflows', label: 'Workflows', icon: GitBranch },
  { id: 'agents', label: 'Agents', icon: Bot },
  { id: 'tools', label: 'Tools', icon: Wrench },
  { id: 'executions', label: 'Executions', icon: Activity },
  { id: 'settings', label: 'Settings', icon: Settings },
];

function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [activeTab, setActiveTab] = useState<NavSection>('overview');
  const [theme, setTheme] = useState<'dark' | 'light'>(() =>
    localStorage.getItem('agentforge_theme') === 'light' ? 'light' : 'dark'
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [workflows, setWorkflows] = useState<WorkflowDto[]>([]);
  const [agents, setAgents] = useState<AgentDto[]>([]);
  const [tools, setTools] = useState<ToolDefinition[]>([]);
  const [executions, setExecutions] = useState<WorkflowExecution[]>([]);
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [health, setHealth] = useState<HealthPayload | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [selectedExecutionId, setSelectedExecutionId] = useState<string | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [runningDemo, setRunningDemo] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    localStorage.setItem('agentforge_theme', theme);
  }, [theme]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  const refreshAll = useCallback(async () => {
    setLoadingData(true);
    try {
      const [ov, wfs, ags, tls, exs, set, logs] = await Promise.all([
        api.overview(),
        api.listWorkflows(),
        api.listAgents(),
        api.listTools(),
        api.listExecutions(),
        api.getSettings(),
        api.getAuditLogs(),
      ]);
      const completedCount = exs.filter((e) => e.status === 'COMPLETED' || e.status === 'COMPLETED_MOCK').length;
      const failedCount = exs.filter((e) => e.status === 'FAILED').length;
      const runningCount = exs.filter((e) => e.status === 'RUNNING').length;
      const totalTok = exs.reduce((s, e) => s + (e.totalTokens || 0), 0);
      const avgDur = exs.length ? Math.round(exs.reduce((s, e) => s + (e.totalDurationMs || 0), 0) / exs.length) : 0;
      setOverview({
        ...ov,
        workflowCount: wfs.length,
        agentCount: ags.length,
        executionCount: exs.length,
        completedExecutions: completedCount,
        failedExecutions: failedCount,
        runningExecutions: runningCount,
        totalTokensUsed: totalTok,
        avgDurationMs: avgDur,
        recentExecutions: exs.slice(0, 8),
      });
      setWorkflows(wfs);
      setAgents(ags);
      setTools(tls);
      setExecutions(exs);
      setSettings(set);
      setHealth(set?.health || null);
      setAuditLogs(logs);
    } catch (e) {
      if (e instanceof Error && e.message === 'Unauthorized') {
        setToken(null);
        setUser(null);
      }
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setCheckingAuth(false);
      return;
    }
    api.me()
      .then((u) => setUser(u))
      .catch(() => {
        setToken(null);
        setUser(null);
      })
      .finally(() => setCheckingAuth(false));
  }, []);

  useEffect(() => {
    if (user) refreshAll();
  }, [user, refreshAll]);

  const navigate = (tab: NavSection, executionId?: string) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
    if (executionId) setSelectedExecutionId(executionId);
  };

  const handleRunWorkflow = async (id: string, input: Record<string, unknown>, async = false, wfObj?: WorkflowDto, singleStepId?: string) => {
    const resolvedWf = wfObj || workflows.find((w) => w.id === id);
    const exec = await api.runWorkflow(id, input, async, resolvedWf, singleStepId);
    await refreshAll();
    setSelectedExecutionId(exec.id);
    setActiveTab('executions');
    showToast(async ? 'Execution started in background' : `Execution finished with status: ${exec.status}`);
  };

  const handleRunDemo = async () => {
    if (!overview?.demoWorkflowId) return;
    setRunningDemo(true);
    try {
      const demoWf = workflows.find((w) => w.id === overview.demoWorkflowId);
      const input = demoWf?.defaultInput && Object.keys(demoWf.defaultInput).length
        ? demoWf.defaultInput
        : { repo_url: 'https://github.com/Peshimam-Ashar-Mohammed/Filza-Interpreter' };
      await handleRunWorkflow(overview.demoWorkflowId, input);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Demo execution failed');
    } finally {
      setRunningDemo(false);
    }
  };

  if (checkingAuth) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-zinc-50 dark:bg-zinc-950 text-xs font-mono text-zinc-500">
        Initializing AgentForge...
      </div>
    );
  }

  if (!user) {
    return <LoginPage onAuthenticated={(u) => setUser(u)} />;
  }

  return (
    <div className="min-h-screen flex bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex w-56 shrink-0 flex-col border-r border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950">
        <div className="h-14 px-4 flex items-center gap-2.5 border-b border-zinc-200 dark:border-zinc-800">
          <div className="h-7 w-7 rounded bg-zinc-900 dark:bg-zinc-100 flex items-center justify-center">
            <Terminal className="h-3.5 w-3.5 text-white dark:text-zinc-950" />
          </div>
          <span className="text-sm font-semibold tracking-tight">AgentForge</span>
        </div>

        <nav className="flex-1 p-2.5 space-y-0.5">
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            const pendingCount = item.id === 'executions' ? (overview?.pendingApprovals || 0) : 0;
            return (
              <button
                key={item.id}
                onClick={() => navigate(item.id)}
                className={`w-full flex items-center justify-between px-3 py-2 rounded text-xs font-medium transition-colors ${
                  active
                    ? 'bg-zinc-100 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100'
                    : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100/70 dark:hover:bg-zinc-900/60 hover:text-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <item.icon className="h-4 w-4" />
                  {item.label}
                </span>
                {pendingCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-600 dark:text-amber-400 font-mono text-[10px]">
                    {pendingCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-zinc-200 dark:border-zinc-800 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="min-w-0">
              <div className="text-xs font-medium truncate">{user.displayName}</div>
              <div className="text-[10px] font-mono text-zinc-500 truncate">{user.role}</div>
            </div>
            <button
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              className="p-1.5 rounded hover:bg-zinc-100 dark:hover:bg-zinc-900 text-zinc-500"
              title="Toggle theme"
            >
              {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>
          </div>
          <button
            onClick={() => {
              setToken(null);
              setUser(null);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900 transition-colors"
          >
            <LogOut className="h-3.5 w-3.5" /> Sign out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="md:hidden h-12 px-4 flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4" />
            <span className="text-sm font-semibold">AgentForge</span>
          </div>
          <button onClick={() => setMobileMenuOpen(!mobileMenuOpen)} className="p-1">
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </header>

        {mobileMenuOpen && (
          <div className="md:hidden border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-2.5 space-y-2">
            <div className="flex flex-wrap gap-1">
              {NAV_ITEMS.map((item) => (
                <button
                  key={item.id}
                  onClick={() => navigate(item.id)}
                  className={`px-3 py-1.5 rounded text-xs font-medium ${
                    activeTab === item.id ? 'bg-zinc-200 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100' : 'text-zinc-500'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div className="flex items-center justify-between pt-2 border-t border-zinc-200 dark:border-zinc-800 text-xs">
              <button
                onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
                className="inline-flex items-center gap-1.5 text-zinc-600 dark:text-zinc-400"
              >
                {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
                {theme === 'dark' ? 'Light theme' : 'Dark theme'}
              </button>
              <button
                onClick={() => {
                  setToken(null);
                  setUser(null);
                }}
                className="inline-flex items-center gap-1.5 text-zinc-600 dark:text-zinc-400"
              >
                <LogOut className="h-3.5 w-3.5" /> Sign out
              </button>
            </div>
          </div>
        )}

        <main className="flex-1 p-4 md:p-6 max-w-7xl w-full mx-auto">
          {activeTab === 'overview' && (
            <OverviewPage
              data={overview}
              executions={executions}
              health={health}
              loading={loadingData}
              onNavigate={navigate}
              onRunDemo={handleRunDemo}
              runningDemo={runningDemo}
            />
          )}
          {activeTab === 'tasks' && (
            <TaskStudioPage
              agents={agents}
              tools={tools}
              mockMode={overview?.mockMode}
              onOpenSettings={() => navigate('settings')}
              onOpenExecution={(id) => navigate('executions', id)}
              onSaveAsWorkflow={async (payload) => {
                await api.createWorkflow(payload);
                await refreshAll();
                showToast('Saved task as reusable workflow');
              }}
              onExecutionComplete={refreshAll}
            />
          )}
          {activeTab === 'workflows' && (
            <WorkflowsPage
              workflows={workflows}
              tools={tools}
              agents={agents}
              onCreate={async (p) => {
                const created = await api.createWorkflow(p);
                await refreshAll();
                showToast('Workflow created');
                return created;
              }}
              onUpdate={async (id, p) => {
                const updated = await api.updateWorkflow(id, p);
                await refreshAll();
                showToast('Workflow saved');
                return updated;
              }}
              onDuplicate={async (id) => {
                await api.duplicateWorkflow(id);
                await refreshAll();
                showToast('Workflow duplicated');
              }}
              onDelete={async (id) => {
                await api.deleteWorkflow(id);
                await refreshAll();
                showToast('Workflow deleted');
              }}
              onRun={handleRunWorkflow}
            />
          )}
          {activeTab === 'agents' && (
            <AgentsPage
              agents={agents}
              tools={tools}
              onCreate={async (p) => {
                await api.createAgent(p);
                await refreshAll();
                showToast('Agent created');
              }}
              onUpdate={async (id, p) => {
                await api.updateAgent(id, p);
                await refreshAll();
                showToast('Agent updated');
              }}
              onDelete={async (id) => {
                await api.deleteAgent(id);
                await refreshAll();
                showToast('Agent deleted');
              }}
            />
          )}
          {activeTab === 'tools' && <ToolsPage tools={tools} />}
          {activeTab === 'executions' && (
            <ExecutionsPage
              executions={executions}
              selectedExecutionId={selectedExecutionId}
              onSelectExecution={setSelectedExecutionId}
              onRefresh={refreshAll}
            />
          )}
          {activeTab === 'settings' && (
            <SettingsPage
              settings={settings}
              auditLogs={auditLogs}
              theme={theme}
              onToggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              onConfigChanged={refreshAll}
            />
          )}
        </main>
      </div>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 right-4 z-50 rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 shadow-lg px-3.5 py-2 text-xs font-medium text-zinc-900 dark:text-zinc-100"
        >
          {toast}
        </div>
      )}
    </div>
  );
}

export default function AppWithBoundary() {
  return (
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
}
