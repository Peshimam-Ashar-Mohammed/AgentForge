import React, { useState } from 'react';
import { Activity, CheckCircle2, Eye, EyeOff, KeyRound, Lock, Moon, Shield, Sun, Trash2, Zap } from 'lucide-react';
import { api } from '../api';
import {
  clearByokConfig,
  DEFAULT_BYOK,
  LLM_PRESETS,
  loadByokConfig,
  saveByokConfig,
  type ByokConfig,
} from '../byok';
import type { AuditLogEntry, SettingsData } from '../types';

export const SettingsPage: React.FC<{
  settings: SettingsData | null;
  auditLogs: AuditLogEntry[];
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onConfigChanged: () => Promise<void>;
}> = ({ settings, auditLogs, theme, onToggleTheme, onConfigChanged }) => {
  const [byok, setByok] = useState<ByokConfig>(() => loadByokConfig());
  const [showKey, setShowKey] = useState(false);
  const [showGhToken, setShowGhToken] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [ghTesting, setGhTesting] = useState(false);
  const [ghResult, setGhResult] = useState<{ ok: boolean; summary: string } | null>(null);

  if (!settings) return null;

  const applyPreset = (preset: (typeof LLM_PRESETS)[number]) => {
    setByok((prev) => ({
      ...prev,
      provider: 'openai',
      baseUrl: preset.baseUrl,
      model: preset.model,
    }));
    setTestResult(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    saveByokConfig(byok);
    setSavedMsg('Saved locally in your browser.');
    setTimeout(() => setSavedMsg(null), 2500);
    await onConfigChanged();
  };

  const handleClear = async () => {
    clearByokConfig();
    setByok({ ...DEFAULT_BYOK });
    setTestResult(null);
    setSavedMsg('Cleared saved browser keys.');
    setTimeout(() => setSavedMsg(null), 2500);
    await onConfigChanged();
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testLlmConnection(byok);
      if (res.ok) {
        setTestResult({
          ok: true,
          message: `Connected to ${res.model} (${res.latencyMs} ms). Reply: "${res.reply || 'OK'}"`,
        });
      } else {
        setTestResult({ ok: false, message: res.error || 'Connection test failed.' });
      }
    } catch (err) {
      setTestResult({ ok: false, message: err instanceof Error ? err.message : 'Connection test failed.' });
    } finally {
      setTesting(false);
    }
  };

  const handleGitHubDiag = async () => {
    setGhTesting(true);
    setGhResult(null);
    try {
      const res = await api.executeTool('github_diagnostic', {
        repoUrl: 'https://github.com/Peshimam-Ashar-Mohammed/Filza-Interpreter',
        sampleFile: 'Interpreter.java',
      });
      if (res.success && res.output?.healthy) {
        const checks = (res.output.checks || {}) as Record<string, { defaultBranch?: string; totalEntries?: number; path?: string; source?: string }>;
        setGhResult({
          ok: true,
          summary: `Healthy (${res.durationMs} ms) — branch: ${checks.metadata?.defaultBranch || 'main'}, tree: ${checks.tree?.totalEntries ?? 0} entries, sample: ${checks.sampleFile?.path || ''} via ${checks.sampleFile?.source || 'cdn'}`,
        });
      } else {
        setGhResult({ ok: false, summary: res.error || 'GitHub diagnostic failed.' });
      }
    } catch (err) {
      setGhResult({ ok: false, summary: err instanceof Error ? err.message : 'Diagnostic failed.' });
    } finally {
      setGhTesting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">Settings</h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            Configure your own API key right in the browser — no Cloudflare dashboard edits needed.
          </p>
        </div>
        <button onClick={onToggleTheme} className="btn-secondary text-xs">
          {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          {theme === 'dark' ? 'Switch to Light' : 'Switch to Dark'}
        </button>
      </div>

      {/* BYOK Card */}
      <form onSubmit={handleSave} className="panel p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-zinc-200 dark:border-zinc-800 pb-3">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
              <KeyRound className="h-3.5 w-3.5 text-blue-500" /> Your AI API Key (BYOK — No Server Setup Required)
            </h3>
            <p className="text-[11px] text-zinc-500 mt-1">
              Stored only in your browser&apos;s <code className="font-mono">localStorage</code> and sent per-request over HTTPS. Never persisted in server databases, responses, or audit logs.
            </p>
          </div>
          {settings.llm.apiKeyConfigured && (
            <span className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-600 dark:text-emerald-400 shrink-0">
              <CheckCircle2 className="h-3.5 w-3.5" /> Key active
            </span>
          )}
        </div>

        <div>
          <div className="text-[11px] font-medium text-zinc-500 mb-1.5">Quick Presets</div>
          <div className="flex flex-wrap gap-1.5">
            {LLM_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p)}
                className={`px-2.5 py-1 rounded border text-xs transition-colors ${
                  byok.baseUrl === p.baseUrl
                    ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                    : 'border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="label">Provider Mode</label>
            <select
              className="input-field text-xs"
              value={byok.provider}
              onChange={(e) => setByok({ ...byok, provider: e.target.value as ByokConfig['provider'] })}
            >
              <option value="auto">Auto (use key if set, else mock)</option>
              <option value="openai">OpenAI-compatible (strict — fail if missing)</option>
              <option value="mock">Mock mode (offline testing)</option>
            </select>
          </div>
          <div>
            <label className="label">Model Name</label>
            <input
              className="input-field font-mono text-xs"
              value={byok.model}
              onChange={(e) => setByok({ ...byok, model: e.target.value })}
              placeholder="llama-3.3-70b-versatile"
            />
          </div>
        </div>

        <div>
          <label className="label">API Base URL (HTTPS, OpenAI-compatible)</label>
          <input
            className="input-field font-mono text-xs"
            value={byok.baseUrl}
            onChange={(e) => setByok({ ...byok, baseUrl: e.target.value })}
            placeholder="https://api.groq.com/openai/v1"
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="label">LLM API Key</label>
            <div className="relative">
              <input
                type={showKey ? 'text' : 'password'}
                className="input-field font-mono text-xs pr-9"
                value={byok.apiKey}
                onChange={(e) => setByok({ ...byok, apiKey: e.target.value })}
                placeholder="gsk_... / sk-..."
                autoComplete="off"
              />
              <button
                type="button"
                onClick={() => setShowKey((s) => !s)}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-200"
                title={showKey ? 'Hide key' : 'Show key'}
              >
                {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>
          <div>
            <label className="label">GitHub Token (optional — avoids rate limits)</label>
            <div className="relative">
              <input
                type={showGhToken ? 'text' : 'password'}
                className="input-field font-mono text-xs pr-9"
                value={byok.githubToken}
                onChange={(e) => setByok({ ...byok, githubToken: e.target.value })}
                placeholder="ghp_... (read-only public repo scope)"
                autoComplete="off"
              />
              <button
                type="button"
                onClick={() => setShowGhToken((s) => !s)}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-200"
                title={showGhToken ? 'Hide token' : 'Show token'}
              >
                {showGhToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>
        </div>

        {testResult && (
          <div
            className={`rounded border px-3 py-2 text-xs font-mono ${
              testResult.ok
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-red-400/50 bg-red-500/10 text-red-700 dark:text-red-300'
            }`}
          >
            {testResult.message}
          </div>
        )}

        {savedMsg && (
          <div className="text-xs text-emerald-600 dark:text-emerald-400">{savedMsg}</div>
        )}

        <div className="rounded border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/60 px-3 py-2 text-[11px] text-zinc-600 dark:text-zinc-400">
          <strong className="text-zinc-800 dark:text-zinc-200">Rate-Limit Protection Enabled:</strong> Public GitHub files read directly via <code className="font-mono">raw.githubusercontent.com</code> (zero 60/hr API limit), REST metadata is edge-cached for 10 min, LLM context is compactly budgeted (~3.5K tokens/step), and HTTP <code className="font-mono">429</code> responses auto-retry with <code className="font-mono">Retry-After</code> backoff. For 5,000 req/hr GitHub metadata &amp; tree access, optionally paste a free read-only token above.
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-200 dark:border-zinc-800">
          <button type="button" onClick={handleClear} className="btn-secondary text-xs">
            <Trash2 className="h-3.5 w-3.5" /> Clear Saved Keys
          </button>
          <div className="flex items-center gap-2">
            <button type="button" onClick={handleTest} disabled={testing} className="btn-secondary text-xs">
              <Zap className="h-3.5 w-3.5" /> {testing ? 'Testing...' : 'Test Connection'}
            </button>
            <button type="submit" className="btn-primary text-xs">
              Save API Key
            </button>
          </div>
        </div>
      </form>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="panel p-4 space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5" /> Active Runtime Provider
          </h3>
          <dl className="grid grid-cols-2 gap-y-2.5 text-xs">
            <dt className="text-zinc-500">Configured mode</dt>
            <dd className="font-mono text-zinc-900 dark:text-zinc-100">{settings.llm.configuredMode}</dd>
            <dt className="text-zinc-500">Active provider</dt>
            <dd className="font-mono text-blue-600 dark:text-blue-400">{settings.llm.activeProvider}</dd>
            <dt className="text-zinc-500">Active model</dt>
            <dd className="font-mono text-zinc-900 dark:text-zinc-100">{settings.llm.activeModel}</dd>
            <dt className="text-zinc-500">API key present</dt>
            <dd className="font-mono">{settings.llm.apiKeyConfigured ? 'Yes (hidden)' : 'No (using mock)'}</dd>
            <dt className="text-zinc-500">Endpoint base URL</dt>
            <dd className="font-mono text-[11px] truncate">{settings.llm.baseUrl}</dd>
            <dt className="text-zinc-500">Timeout</dt>
            <dd className="font-mono">{settings.llm.timeoutSeconds}s</dd>
          </dl>
          {settings.llm.error && (
            <div className="rounded border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300 font-mono">
              {settings.llm.error}
            </div>
          )}
        </div>

        <div className="panel p-4 space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
            <Shield className="h-3.5 w-3.5" /> Security Controls
          </h3>
          <dl className="grid grid-cols-2 gap-y-2.5 text-xs">
            <dt className="text-zinc-500">SSRF protection</dt>
            <dd className="font-mono text-emerald-600 dark:text-emerald-400">Enabled</dd>
            <dt className="text-zinc-500">Shell execution</dt>
            <dd className="font-mono text-zinc-900 dark:text-zinc-100">Disabled</dd>
            <dt className="text-zinc-500">Arbitrary code exec</dt>
            <dd className="font-mono text-zinc-900 dark:text-zinc-100">Disabled</dd>
            <dt className="text-zinc-500">GitHub token</dt>
            <dd className="font-mono">{settings.security.githubTokenConfigured ? 'Configured (hidden)' : 'Unauthenticated'}</dd>
            <dt className="text-zinc-500">Mock GitHub fallback</dt>
            <dd className="font-mono">{settings.security.githubMockFallbackEnabled ? 'Enabled' : 'Disabled'}</dd>
            <dt className="text-zinc-500">Prompt-injection boundary</dt>
            <dd className="font-mono text-emerald-600 dark:text-emerald-400">
              {settings.security.promptInjectionBoundary === false ? 'Disabled' : 'Enabled'}
            </dd>
          </dl>
          <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800">
            <div className="text-[11px] text-zinc-500 mb-1.5">Allowed HTTP GET Domains</div>
            <div className="flex flex-wrap gap-1.5">
              {settings.security.allowedHttpDomains.map((d) => (
                <span key={d} className="px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 font-mono text-[11px]">
                  {d}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* System Health & Readiness Matrix */}
      {settings.health?.checks && (
        <div className="panel p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 dark:border-zinc-800 pb-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
              <Activity className="h-3.5 w-3.5 text-emerald-500" /> System Health &amp; Diagnostics (v{settings.health.version})
            </h3>
            <button
              type="button"
              onClick={handleGitHubDiag}
              disabled={ghTesting}
              className="btn-secondary text-xs px-2.5 py-1"
            >
              <Zap className="h-3 w-3" /> {ghTesting ? 'Checking GitHub...' : 'Run Live GitHub Diagnostic'}
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-2.5">
            {Object.entries(settings.health.checks).map(([key, entry]) => {
              const healthy = entry.status === 'ok' || entry.status === 'ready' || entry.status === 'authenticated' || entry.status === 'configured' || entry.status === 'external_postgres';
              const bad = entry.status === 'misconfigured';
              return (
                <div
                  key={key}
                  className={`rounded border p-2.5 space-y-1 ${
                    bad
                      ? 'border-red-400/50 bg-red-500/10'
                      : healthy
                        ? 'border-emerald-500/30 bg-emerald-500/5'
                        : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/60'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-mono uppercase text-zinc-500">{key}</span>
                    <span
                      className={`text-[10px] font-mono font-semibold ${
                        bad ? 'text-red-600 dark:text-red-400' : healthy ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {entry.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-600 dark:text-zinc-400 leading-snug">{entry.detail}</p>
                </div>
              );
            })}
          </div>
          {ghResult && (
            <div
              className={`rounded border px-3 py-2 text-xs font-mono ${
                ghResult.ok
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-red-400/50 bg-red-500/10 text-red-700 dark:text-red-300'
              }`}
            >
              {ghResult.summary}
            </div>
          )}
        </div>
      )}

      <div className="panel overflow-hidden">
        <div className="px-4 py-2.5 border-b border-zinc-200 dark:border-zinc-800">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
            Audit Trail (Latest {auditLogs.length})
          </h3>
        </div>
        <div className="overflow-x-auto max-h-80">
          <table className="w-full text-xs">
            <thead className="bg-zinc-50 dark:bg-zinc-900/80 border-b border-zinc-200 dark:border-zinc-800 text-zinc-500 sticky top-0">
              <tr>
                <th className="text-left font-medium px-4 py-2">Timestamp</th>
                <th className="text-left font-medium px-4 py-2">Actor</th>
                <th className="text-left font-medium px-4 py-2">Action</th>
                <th className="text-left font-medium px-4 py-2">Resource</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {auditLogs.map((log) => (
                <tr key={log.id}>
                  <td className="px-4 py-2 font-mono text-zinc-500 whitespace-nowrap">
                    {new Date(log.createdAt).toLocaleString()}
                  </td>
                  <td className="px-4 py-2 font-mono">{log.actor}</td>
                  <td className="px-4 py-2 font-mono text-blue-600 dark:text-blue-400">{log.action}</td>
                  <td className="px-4 py-2 font-mono text-zinc-500">
                    {log.resourceType}{log.resourceId ? `:${log.resourceId.slice(0, 8)}` : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
