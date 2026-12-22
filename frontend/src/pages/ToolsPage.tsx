import React, { useState } from 'react';
import { Play, ShieldCheck, Wrench } from 'lucide-react';
import { api } from '../api';
import type { ToolDefinition, ToolResult } from '../types';
import { StatusBadge } from '../components/StatusBadge';

export const ToolsPage: React.FC<{ tools: ToolDefinition[] }> = ({ tools }) => {
  const [selected, setSelected] = useState<ToolDefinition | null>(tools[0] || null);
  const [argsText, setArgsText] = useState<string>(() => buildDefaultArgs(tools[0]));
  const [result, setResult] = useState<ToolResult | null>(null);
  const [running, setRunning] = useState(false);

  const chooseTool = (tool: ToolDefinition) => {
    setSelected(tool);
    setArgsText(buildDefaultArgs(tool));
    setResult(null);
  };

  const runTest = async () => {
    if (!selected) return;
    setRunning(true);
    try {
      const parsed = JSON.parse(argsText || '{}');
      const res = await api.executeTool(selected.name, parsed);
      setResult(res);
    } catch (e) {
      setResult({
        toolName: selected.name,
        success: false,
        output: {},
        error: e instanceof Error ? e.message : 'Invalid JSON arguments',
        durationMs: 0,
      });
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">Tool Registry</h2>
        <p className="text-xs text-zinc-500 mt-0.5">
          Schema-validated, permission-bounded tools. No shell execution or arbitrary filesystem access permitted.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 space-y-2">
          {tools.map((t) => {
            const active = selected?.name === t.name;
            return (
              <button
                key={t.name}
                onClick={() => chooseTool(t)}
                className={`w-full text-left p-3.5 rounded-md border transition-colors ${
                  active
                    ? 'border-blue-500 bg-blue-50/40 dark:bg-blue-950/20'
                    : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-zinc-400 dark:hover:border-zinc-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 font-mono text-sm font-medium text-zinc-900 dark:text-zinc-100">
                    <Wrench className="h-3.5 w-3.5 text-zinc-500" />
                    {t.name}
                  </span>
                  <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-500">
                    {t.category}
                  </span>
                </div>
                <p className="text-xs text-zinc-500 mt-1.5 line-clamp-2">{t.description}</p>
              </button>
            );
          })}
        </div>

        <div className="lg:col-span-7">
          {selected && (
            <div className="panel p-5 space-y-4">
              <div className="border-b border-zinc-200 dark:border-zinc-800 pb-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-mono text-base font-semibold text-zinc-900 dark:text-zinc-100">{selected.name}</h3>
                  <span className="text-[11px] font-mono text-zinc-500">{selected.category}</span>
                </div>
                <p className="text-xs text-zinc-500 mt-1">{selected.description}</p>
                <div className="mt-2.5 flex items-start gap-2 rounded bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 px-3 py-2 text-[11px] text-zinc-600 dark:text-zinc-400">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-500 shrink-0 mt-0.5" />
                  <span>{selected.safetyNote}</span>
                </div>
              </div>

              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 mb-2">Input Schema</h4>
                <div className="overflow-x-auto border border-zinc-200 dark:border-zinc-800 rounded">
                  <table className="w-full text-xs">
                    <thead className="bg-zinc-50 dark:bg-zinc-950 text-zinc-500 border-b border-zinc-200 dark:border-zinc-800">
                      <tr>
                        <th className="text-left px-3 py-1.5 font-medium">Field</th>
                        <th className="text-left px-3 py-1.5 font-medium">Type</th>
                        <th className="text-left px-3 py-1.5 font-medium">Req</th>
                        <th className="text-left px-3 py-1.5 font-medium">Description</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                      {selected.inputSchema.map((f) => (
                        <tr key={f.name}>
                          <td className="px-3 py-1.5 font-mono text-zinc-900 dark:text-zinc-100">{f.name}</td>
                          <td className="px-3 py-1.5 font-mono text-zinc-500">{f.type}</td>
                          <td className="px-3 py-1.5">{f.required ? 'yes' : 'no'}</td>
                          <td className="px-3 py-1.5 text-zinc-500">{f.description}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Test Invocation</h4>
                  <button onClick={runTest} disabled={running} className="btn-primary px-2.5 py-1 text-xs">
                    <Play className="h-3 w-3" /> {running ? 'Running...' : 'Execute Tool'}
                  </button>
                </div>
                <textarea
                  className="input-field font-mono text-xs min-h-[110px]"
                  value={argsText}
                  onChange={(e) => setArgsText(e.target.value)}
                />
              </div>

              {result && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <div className="flex items-center gap-2">
                      <StatusBadge status={result.success ? 'SUCCESS' : 'ERROR'} />
                      <span className="font-mono text-[11px] text-zinc-500">{result.durationMs} ms</span>
                    </div>
                  </div>
                  <pre className="code-block max-h-60">
                    {JSON.stringify(result.success ? result.output : { error: result.error }, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

function buildDefaultArgs(tool?: ToolDefinition): string {
  if (!tool) return '{}';
  const obj: Record<string, unknown> = {};
  for (const field of tool.inputSchema) {
    if (field.defaultValue !== undefined && field.defaultValue !== null) {
      obj[field.name] = field.defaultValue;
    } else if (tool.name === 'calculator' && field.name === 'expression') {
      obj[field.name] = '(42 * 3) + 18';
    } else if (tool.name === 'github_repo' && field.name === 'repoUrl') {
      obj[field.name] = 'https://github.com/spring-projects/spring-boot';
    } else if (tool.name === 'http_get' && field.name === 'url') {
      obj[field.name] = 'https://api.github.com/repos/spring-projects/spring-boot';
    } else if (tool.name === 'text_json' && field.name === 'input') {
      obj[field.name] = 'AgentForge orchestrates bounded AI workflows safely.';
    } else if (tool.name === 'workflow_log' && field.name === 'message') {
      obj[field.name] = 'Test log entry from Tool Registry UI';
    } else if (field.required) {
      obj[field.name] = '';
    }
  }
  return JSON.stringify(obj, null, 2);
}
