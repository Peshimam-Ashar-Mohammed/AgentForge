import React, { useMemo, useState } from 'react';
import { Clock, Lock, Play, Search, ShieldCheck, Wrench } from 'lucide-react';
import { api } from '../api';
import type { ToolDefinition, ToolResult } from '../types';
import { StatusBadge } from '../components/StatusBadge';

export const ToolsPage: React.FC<{ tools: ToolDefinition[] }> = ({ tools }) => {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<string>('all');
  const [selected, setSelected] = useState<ToolDefinition | null>(tools[0] || null);
  const [argsText, setArgsText] = useState<string>(() => buildDefaultArgs(tools[0]));
  const [result, setResult] = useState<ToolResult | null>(null);
  const [running, setRunning] = useState(false);

  const categories = useMemo(() => {
    const set = new Set<string>(tools.map((t) => t.category));
    return ['all', ...Array.from(set).sort()];
  }, [tools]);

  const filteredTools = useMemo(
    () =>
      tools.filter((t) => {
        if (category !== 'all' && t.category !== category) return false;
        if (!search.trim()) return true;
        return `${t.name} ${t.description} ${t.category} ${t.permission || ''}`
          .toLowerCase()
          .includes(search.toLowerCase());
      }),
    [tools, category, search]
  );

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
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">Tool Registry</h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            {tools.length} schema-validated, permission-bounded tools. No shell execution or arbitrary code execution permitted.
          </p>
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="h-3.5 w-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            className="w-full rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 pl-9 pr-3 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            placeholder="Filter tools..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {/* Category Filter Pills */}
      <div className="flex flex-wrap gap-1.5">
        {categories.map((cat) => (
          <button
            key={cat}
            onClick={() => setCategory(cat)}
            className={`px-2.5 py-1 rounded border text-[11px] font-mono uppercase transition-colors ${
              category === cat
                ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                : 'border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800/60'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 space-y-2 max-h-[75vh] overflow-y-auto pr-1">
          {filteredTools.length === 0 ? (
            <div className="panel p-6 text-center text-xs text-zinc-500">
              No tools match your search or category filter.
            </div>
          ) : (
            filteredTools.map((t) => {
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
                      <Wrench className="h-3.5 w-3.5 text-zinc-500 shrink-0" />
                      {t.name}
                    </span>
                    <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-500">
                      {t.category}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-500 mt-1.5 line-clamp-2">{t.description}</p>
                </button>
              );
            })
          )}
        </div>

        <div className="lg:col-span-7">
          {selected && (
            <div className="panel p-5 space-y-4">
              <div className="border-b border-zinc-200 dark:border-zinc-800 pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-mono text-base font-semibold text-zinc-900 dark:text-zinc-100">{selected.name}</h3>
                  <div className="flex items-center gap-2 text-[10px] font-mono text-zinc-500">
                    {selected.permission && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700">
                        <Lock className="h-2.5 w-2.5" /> {selected.permission}
                      </span>
                    )}
                    {selected.timeoutMs && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700">
                        <Clock className="h-2.5 w-2.5" /> {Math.round(selected.timeoutMs / 1000)}s max
                      </span>
                    )}
                  </div>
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
                  className="input-field font-mono text-xs min-h-[120px]"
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
                  <pre className="code-block max-h-72">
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

const DEFAULT_REPO = 'https://github.com/Peshimam-Ashar-Mohammed/Filza-Interpreter';

function buildDefaultArgs(tool?: ToolDefinition): string {
  if (!tool) return '{}';
  const obj: Record<string, unknown> = {};
  for (const field of tool.inputSchema) {
    if (field.defaultValue !== undefined && field.defaultValue !== null) {
      obj[field.name] = field.defaultValue;
    } else if (field.name === 'repoUrl') {
      obj[field.name] = DEFAULT_REPO;
    } else if (tool.name === 'github_file' && field.name === 'path') {
      obj[field.name] = 'Main.java';
    } else if (tool.name === 'github_diagnostic' && field.name === 'sampleFile') {
      obj[field.name] = 'Interpreter.java';
    } else if (tool.name === 'calculator' && field.name === 'expression') {
      obj[field.name] = '(42 * 3) + 18';
    } else if (tool.name === 'http_get' && field.name === 'url') {
      obj[field.name] = 'https://api.github.com/repos/Peshimam-Ashar-Mohammed/Filza-Interpreter';
    } else if (tool.name === 'url_validate' && field.name === 'url') {
      obj[field.name] = 'https://api.github.com/repos/Peshimam-Ashar-Mohammed/Filza-Interpreter';
    } else if (tool.name === 'text_json' && field.name === 'input') {
      obj[field.name] = 'AgentForge orchestrates bounded AI workflows safely.';
    } else if (tool.name === 'text_diff' && field.name === 'left') {
      obj[field.name] = 'line one\nline two\nline three';
    } else if (tool.name === 'text_diff' && field.name === 'right') {
      obj[field.name] = 'line one\nline TWO\nline three\nline four';
    } else if (tool.name === 'csv_inspect' && field.name === 'csv') {
      obj[field.name] = 'service,latency_ms,status\napi,42,ok\nworker,18,ok\ndb,115,warn';
    } else if (tool.name === 'json_transform' && field.name === 'json') {
      obj[field.name] = '{"service":{"name":"AgentForge","version":"2.1.0"}}';
    } else if (tool.name === 'json_transform' && field.name === 'path') {
      obj[field.name] = 'service.version';
    } else if (tool.name === 'web_research' && field.name === 'query') {
      obj[field.name] = 'WebAssembly Component Model';
    } else if (tool.name === 'regex_extract' && field.name === 'text') {
      obj[field.name] = 'Alert from 10.0.1.5 at 2026-12-24T10:00:00Z see https://agentforge.dev cc ops@agentforge.dev';
    } else if (tool.name === 'unit_convert' && field.name === 'value') {
      obj[field.name] = 4.5;
    } else if (tool.name === 'unit_convert' && field.name === 'from') {
      obj[field.name] = 'TB';
    } else if (tool.name === 'unit_convert' && field.name === 'to') {
      obj[field.name] = 'GB';
    } else if (tool.name === 'markdown_table' && field.name === 'data') {
      obj[field.name] = '[{"service":"auth","errors":12},{"service":"payments","errors":410}]';
    } else if (tool.name === 'workflow_log' && field.name === 'message') {
      obj[field.name] = 'Test log entry from Tool Registry UI';
    } else if (field.required) {
      obj[field.name] = '';
    }
  }
  return JSON.stringify(obj, null, 2);
}
