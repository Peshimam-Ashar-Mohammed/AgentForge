import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

// Pure-React, XSS-safe Markdown renderer (zero dangerouslySetInnerHTML).
// Supports: headings, paragraphs, bold, italic, strikethrough, inline code,
// fenced code blocks with copy button, tables, ordered/unordered lists,
// blockquotes, horizontal rules, and safe http/https links.

const CodeBlock: React.FC<{ language: string; code: string }> = ({ language, code }) => {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard unavailable
    }
  };
  return (
    <div className="my-3 rounded-md border border-zinc-200 dark:border-zinc-800 overflow-hidden bg-zinc-100 dark:bg-zinc-950">
      <div className="flex items-center justify-between px-3 py-1.5 bg-zinc-200/70 dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800 text-[10px] font-mono text-zinc-500">
        <span>{language || 'code'}</span>
        <button
          type="button"
          onClick={copy}
          className="inline-flex items-center gap-1 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
        >
          {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="p-3 overflow-x-auto font-mono text-xs leading-relaxed text-zinc-800 dark:text-zinc-200">
        <code>{code}</code>
      </pre>
    </div>
  );
};

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Matches: `code`, **bold**, __bold__, *italic*, ~~strike~~, [label](url)
  const regex = /(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|\*[^*\n]+\*|\[[^\]]+\]\([^)]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const k = `${keyPrefix}-${idx++}`;
    if (token.startsWith('`')) {
      nodes.push(
        <code
          key={k}
          className="px-1.5 py-0.5 rounded bg-zinc-200/70 dark:bg-zinc-800 font-mono text-[0.85em] text-zinc-900 dark:text-zinc-100"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('**') || token.startsWith('__')) {
      nodes.push(
        <strong key={k} className="font-semibold text-zinc-900 dark:text-zinc-100">
          {renderInline(token.slice(2, -2), k)}
        </strong>
      );
    } else if (token.startsWith('~~')) {
      nodes.push(
        <del key={k} className="line-through text-zinc-500">
          {token.slice(2, -2)}
        </del>
      );
    } else if (token.startsWith('*')) {
      nodes.push(
        <em key={k} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    } else if (token.startsWith('[')) {
      const m = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (m && /^https?:\/\//i.test(m[2].trim())) {
        nodes.push(
          <a
            key={k}
            href={m[2].trim()}
            target="_blank"
            rel="noopener noreferrer"
            className="text-blue-600 dark:text-blue-400 hover:underline break-all"
          >
            {m[1]}
          </a>
        );
      } else {
        nodes.push(token);
      }
    }
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

export const MarkdownRenderer: React.FC<{ content: string; className?: string }> = ({ content, className = '' }) => {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const elements: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    const fence = line.match(/^```([a-zA-Z0-9_-]*)\s*$/);
    if (fence) {
      const lang = fence[1] || '';
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing ```
      elements.push(<CodeBlock key={`cb-${i}`} language={lang} code={codeLines.join('\n')} />);
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      elements.push(<hr key={`hr-${i}`} className="my-4 border-zinc-200 dark:border-zinc-800" />);
      i++;
      continue;
    }

    // Headings
    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      const level = heading[1].length;
      const text = heading[2].trim();
      const cls =
        level === 1
          ? 'text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 mt-4 mb-2 pb-1.5 border-b border-zinc-200 dark:border-zinc-800'
          : level === 2
          ? 'text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 mt-4 mb-1.5'
          : level === 3
          ? 'text-xs font-semibold uppercase tracking-wider text-zinc-600 dark:text-zinc-300 mt-3 mb-1'
          : 'text-xs font-semibold text-zinc-700 dark:text-zinc-300 mt-2.5 mb-1';
      elements.push(
        <div key={`h-${i}`} className={cls} role="heading" aria-level={level}>
          {renderInline(text, `h-${i}`)}
        </div>
      );
      i++;
      continue;
    }

    // Blockquote
    if (line.trimStart().startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trimStart().startsWith('>')) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      elements.push(
        <blockquote
          key={`bq-${i}`}
          className="my-2.5 pl-3 border-l-2 border-blue-500/50 text-xs text-zinc-600 dark:text-zinc-400 space-y-1"
        >
          {quoteLines.map((ql, qi) => (
            <p key={qi}>{renderInline(ql, `bq-${i}-${qi}`)}</p>
          ))}
        </blockquote>
      );
      continue;
    }

    // GFM Table
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[i + 1])
    ) {
      const headers = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      elements.push(
        <div key={`tbl-${i}`} className="my-3 overflow-x-auto rounded border border-zinc-200 dark:border-zinc-800">
          <table className="w-full text-xs">
            <thead className="bg-zinc-50 dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400">
              <tr>
                {headers.map((h, hi) => (
                  <th key={hi} className="text-left font-medium px-3 py-2 whitespace-nowrap">
                    {renderInline(h, `th-${i}-${hi}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {rows.map((r, ri) => (
                <tr key={ri} className="hover:bg-zinc-50/70 dark:hover:bg-zinc-900/40">
                  {headers.map((_, ci) => (
                    <td key={ci} className="px-3 py-2 text-zinc-700 dark:text-zinc-300 align-top">
                      {renderInline(r[ci] ?? '', `td-${i}-${ri}-${ci}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Unordered list
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: { indent: number; text: string }[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const m = lines[i].match(/^(\s*)[-*+]\s+(.+)$/)!;
        items.push({ indent: Math.min(2, Math.floor(m[1].length / 2)), text: m[2] });
        i++;
      }
      elements.push(
        <ul key={`ul-${i}`} className="my-2 space-y-1 text-xs leading-relaxed text-zinc-700 dark:text-zinc-300 list-disc pl-5">
          {items.map((it, ii) => (
            <li key={ii} style={it.indent > 0 ? { marginLeft: `${it.indent * 16}px` } : undefined}>
              {renderInline(it.text, `ul-${i}-${ii}`)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        const m = lines[i].match(/^\s*\d+[.)]\s+(.+)$/)!;
        items.push(m[1]);
        i++;
      }
      elements.push(
        <ol key={`ol-${i}`} className="my-2 space-y-1 text-xs leading-relaxed text-zinc-700 dark:text-zinc-300 list-decimal pl-5">
          {items.map((it, ii) => (
            <li key={ii}>{renderInline(it, `ol-${i}-${ii}`)}</li>
          ))}
        </ol>
      );
      continue;
    }

    // Paragraph (preserve consecutive line breaks cleanly)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^```/.test(lines[i]) &&
      !/^#{1,6}\s+/.test(lines[i]) &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i]) &&
      !lines[i].trimStart().startsWith('>') &&
      !/^(-{3,}|\*{3,}|_{3,})$/.test(lines[i].trim())
    ) {
      if (
        lines[i].includes('|') &&
        i + 1 < lines.length &&
        /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[i + 1])
      ) {
        break;
      }
      paraLines.push(lines[i]);
      i++;
    }
    elements.push(
      <p key={`p-${i}`} className="my-2 text-xs leading-relaxed text-zinc-700 dark:text-zinc-300 whitespace-pre-wrap break-words">
        {renderInline(paraLines.join('\n'), `p-${i}`)}
      </p>
    );
  }

  return <div className={`min-w-0 break-words ${className}`}>{elements}</div>;
};
