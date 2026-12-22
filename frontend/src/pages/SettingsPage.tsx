import React from 'react';
import { Lock, Moon, Shield, Sun } from 'lucide-react';
import type { AuditLogEntry, SettingsData } from '../types';

export const SettingsPage: React.FC<{
  settings: SettingsData | null;
  auditLogs: AuditLogEntry[];
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}> = ({ settings, auditLogs, theme, onToggleTheme }) => {
  if (!settings) return null;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">Settings</h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            Non-secret runtime configuration, security posture, LLM adapter status, and audit trail.
          </p>
        </div>
        <button onClick={onToggleTheme} className="btn-secondary text-xs">
          {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          {theme === 'dark' ? 'Switch to Light' : 'Switch to Dark'}
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="panel p-4 space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5" /> LLM Provider Adapter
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
          {!settings.llm.apiKeyConfigured && (
            <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 text-[11px] text-zinc-500 space-y-1">
              <div className="font-medium text-zinc-700 dark:text-zinc-300">Enable a real OpenAI-compatible LLM (server-side secrets only):</div>
              <pre className="code-block text-[10px] p-2">
{`# Cloudflare Workers:
npx wrangler secret put LLM_API_KEY
npx wrangler secret put LLM_BASE_URL   # e.g. https://api.groq.com/openai/v1
npx wrangler secret put LLM_MODEL      # e.g. llama-3.3-70b-versatile`}
              </pre>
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
