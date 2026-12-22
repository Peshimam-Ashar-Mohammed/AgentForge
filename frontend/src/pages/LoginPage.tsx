import React, { useState } from 'react';
import { ShieldCheck, Terminal } from 'lucide-react';
import { api, setToken } from '../api';
import type { AuthUser } from '../types';

export const LoginPage: React.FC<{ onAuthenticated: (user: AuthUser) => void }> = ({ onAuthenticated }) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('admin@agentforge.local');
  const [password, setPassword] = useState('AgentForge!2026');
  const [displayName, setDisplayName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = mode === 'login'
        ? await api.login(email, password)
        : await api.register(email, displayName, password);
      setToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-zinc-950 flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="flex items-center gap-2.5 mb-6">
          <div className="h-8 w-8 rounded bg-zinc-900 dark:bg-zinc-100 flex items-center justify-center">
            <Terminal className="h-4 w-4 text-white dark:text-zinc-950" />
          </div>
          <div>
            <h1 className="text-base font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">AgentForge</h1>
            <p className="text-xs text-zinc-500">AI Workflow Orchestration Platform</p>
          </div>
        </div>

        <div className="panel p-6">
          <div className="flex border-b border-zinc-200 dark:border-zinc-800 mb-5">
            <button
              type="button"
              onClick={() => { setMode('login'); setError(null); }}
              className={`pb-2 pr-4 text-xs font-medium border-b-2 transition-colors ${
                mode === 'login'
                  ? 'border-blue-600 text-zinc-900 dark:text-zinc-100'
                  : 'border-transparent text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300'
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => { setMode('register'); setError(null); }}
              className={`pb-2 px-4 text-xs font-medium border-b-2 transition-colors ${
                mode === 'register'
                  ? 'border-blue-600 text-zinc-900 dark:text-zinc-100'
                  : 'border-transparent text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300'
              }`}
            >
              Create account
            </button>
          </div>

          <form onSubmit={submit} className="space-y-4">
            {mode === 'register' && (
              <div>
                <label className="label" htmlFor="displayName">Display Name</label>
                <input
                  id="displayName"
                  className="input-field"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Alex Rivera"
                  required
                />
              </div>
            )}
            <div>
              <label className="label" htmlFor="email">Email</label>
              <input
                id="email"
                type="email"
                className="input-field"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="label" htmlFor="password">Password</label>
              <input
                id="password"
                type="password"
                className="input-field"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={8}
              />
            </div>

            {error && (
              <div className="rounded border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            <button type="submit" disabled={loading} className="btn-primary w-full">
              {loading ? 'Authenticating...' : mode === 'login' ? 'Sign in to workspace' : 'Create operator account'}
            </button>
          </form>

          {mode === 'login' && (
            <div className="mt-4 pt-4 border-t border-zinc-200 dark:border-zinc-800 flex items-start gap-2 text-[11px] text-zinc-500">
              <ShieldCheck className="h-3.5 w-3.5 text-zinc-400 shrink-0 mt-0.5" />
              <span>
                Local dev account pre-filled: <code className="font-mono text-zinc-700 dark:text-zinc-300">admin@agentforge.local</code>. Works offline with deterministic mock LLM provider.
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
