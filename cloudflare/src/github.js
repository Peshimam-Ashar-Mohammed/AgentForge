// Reliable, rate-limit-resilient GitHub REST API + raw CDN retrieval.
// Supports:
// - https://github.com/owner/repo
// - https://github.com/owner/repo.git
// - https://github.com/owner/repo/tree/<branch>/<subdir>
// - https://github.com/owner/repo/blob/<branch>/<path>
// - owner/repo

const GITHUB_CACHE_TTL_SECONDS = 600;
const DEFAULT_FILE_BYTES = 20_000;
const MAX_FILE_BYTES = 100_000;
const MAX_TREE_ENTRIES = 200;

const _ghMemCache = new Map();

export function clearGitHubCache() {
  _ghMemCache.clear();
}

export function parseGitHubRef(raw) {
  const value = String(raw || '').trim();
  if (!value) {
    throw new Error('GitHub repository URL or owner/repo is required.');
  }

  let pathname;
  if (value.startsWith('http://') || value.startsWith('https://')) {
    let u;
    try {
      u = new URL(value);
    } catch {
      throw new Error(`Malformed GitHub URL: ${value}`);
    }
    const host = u.hostname.toLowerCase();
    if (!['github.com', 'www.github.com', 'api.github.com', 'raw.githubusercontent.com'].includes(host)) {
      throw new Error('Only github.com repository URLs are accepted.');
    }
    pathname = u.pathname;
    if (host === 'api.github.com') {
      pathname = pathname.replace(/^\/repos\//, '');
    }
  } else {
    pathname = value;
  }

  const cleaned = pathname.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length < 2) {
    throw new Error("Expected format 'owner/repo' or 'https://github.com/owner/repo'.");
  }

  const owner = parts[0].replace(/\.git$/i, '');
  const repo = parts[1].replace(/\.git$/i, '');
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) {
    throw new Error(`Invalid GitHub owner or repository name: ${owner}/${repo}`);
  }

  let branch = null;
  let path = null;
  let kind = 'repo';

  if (parts.length >= 4 && (parts[2] === 'tree' || parts[2] === 'blob')) {
    kind = parts[2];
    branch = decodeURIComponent(parts[3]);
    if (parts.length > 4) {
      path = parts.slice(4).map(decodeURIComponent).join('/');
    }
  }

  return { owner, repo, fullName: `${owner}/${repo}`, branch, path, kind };
}

export function isRateLimitError(msg) {
  return /rate limit|HTTP 429|HTTP 403.*rate/i.test(String(msg || ''));
}

function ghHeaders(env) {
  const h = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'AgentForge/2.0',
  };
  if (env?.GITHUB_TOKEN && String(env.GITHUB_TOKEN).trim()) {
    h.Authorization = `Bearer ${String(env.GITHUB_TOKEN).trim()}`;
  }
  return h;
}

function decodeBase64Utf8(b64) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

function truncateText(str, max) {
  const s = String(str ?? '');
  return s.length > max ? `${s.slice(0, max)}\n...[truncated ${s.length - max} chars]` : s;
}

function encodeRepoPath(relPath) {
  return String(relPath)
    .replace(/^\/+/, '')
    .split('/')
    .map(encodeURIComponent)
    .join('/');
}

async function readCache(key, asText = false) {
  const mem = _ghMemCache.get(key);
  if (mem && mem.expiresAt > Date.now()) return mem.data;
  try {
    if (typeof caches !== 'undefined' && caches.default) {
      const hit = await caches.default.match(key);
      if (hit) {
        const data = asText ? await hit.text() : await hit.json();
        _ghMemCache.set(key, { data, expiresAt: Date.now() + GITHUB_CACHE_TTL_SECONDS * 1000 });
        return data;
      }
    }
  } catch { /* ignore cache API unavailability */ }
  return null;
}

async function writeCache(key, data, contentType) {
  _ghMemCache.set(key, { data, expiresAt: Date.now() + GITHUB_CACHE_TTL_SECONDS * 1000 });
  try {
    if (typeof caches !== 'undefined' && caches.default) {
      const body = typeof data === 'string' ? data : JSON.stringify(data);
      await caches.default.put(
        key,
        new Response(body, {
          headers: {
            'Content-Type': contentType,
            'Cache-Control': `public, max-age=${GITHUB_CACHE_TTL_SECONDS}`,
          },
        })
      );
    }
  } catch { /* ignore cache write errors */ }
}

function normalizeGitHubHttpError(resp, errBody, contextLabel) {
  const remaining = resp.headers?.get?.('x-ratelimit-remaining');
  const reset = resp.headers?.get?.('x-ratelimit-reset');
  const detail = errBody?.message ? `: ${errBody.message}` : '';

  if (resp.status === 429 || (resp.status === 403 && remaining === '0')) {
    return new Error(
      `GitHub API rate limit exceeded (reset=${reset || 'unknown'}). Add a free read-only GitHub token in Settings for 5,000 req/hr.`
    );
  }
  if (resp.status === 404) {
    return new Error(`GitHub 404 Not Found (${contextLabel})${detail}`);
  }
  if (resp.status === 409) {
    return new Error(`GitHub 409 Conflict — repository may be empty (${contextLabel})${detail}`);
  }
  if (resp.status === 422) {
    return new Error(`GitHub 422 Unprocessable Entity (${contextLabel})${detail}`);
  }
  if (resp.status === 401) {
    return new Error(`GitHub 401 Unauthorized — verify GITHUB_TOKEN.${detail}`);
  }
  return new Error(`GitHub API HTTP ${resp.status} (${contextLabel})${detail}`);
}

export async function fetchGitHubJson(url, env = {}, contextLabel = url, timeoutMs = 15000) {
  const hasToken = Boolean(env?.GITHUB_TOKEN && String(env.GITHUB_TOKEN).trim());
  if (!hasToken) {
    const cached = await readCache(url, false);
    if (cached !== null) return cached;
  }

  // Only retry transient 5xx once; never endlessly retry permanent 404/409/422 or rate limits
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetch(url, { headers: ghHeaders(env), signal: ctrl.signal });
      if (resp.status >= 500 && attempt === 0) {
        await new Promise((r) => setTimeout(r, 400));
        continue;
      }
      if (!resp.ok) {
        let errBody = null;
        try { errBody = await resp.json(); } catch { /* ignore */ }
        throw normalizeGitHubHttpError(resp, errBody, contextLabel);
      }
      const data = await resp.json();
      if (!hasToken) {
        await writeCache(url, data, 'application/json');
      }
      return data;
    } catch (e) {
      if (e.name === 'AbortError') {
        throw new Error(`GitHub API request timed out after ${timeoutMs}ms (${contextLabel})`);
      }
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
}

export async function fetchGitHubRawText(owner, repo, ref, relPath, timeoutMs = 15000) {
  const branch = ref && String(ref).trim() ? encodeURIComponent(String(ref).trim()) : 'HEAD';
  const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${encodeRepoPath(relPath)}`;

  const cached = await readCache(rawUrl, true);
  if (cached !== null) return { url: rawUrl, text: cached, cached: true };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(rawUrl, { headers: { 'User-Agent': 'AgentForge/2.0' }, signal: ctrl.signal });
    if (!resp.ok) {
      const err = new Error(`raw.githubusercontent.com HTTP ${resp.status} for '${owner}/${repo}/${relPath}' (ref=${branch})`);
      err.status = resp.status;
      throw err;
    }
    const text = await resp.text();
    await writeCache(rawUrl, text, 'text/plain; charset=utf-8');
    return { url: rawUrl, text, cached: false };
  } catch (e) {
    if (e.name === 'AbortError') {
      throw new Error(`raw.githubusercontent.com timed out after ${timeoutMs}ms for '${relPath}'`);
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export async function getGitHubRepoMetadata(args, env = {}) {
  const ref = parseGitHubRef(args.repoUrl);
  try {
    const d = await fetchGitHubJson(
      `https://api.github.com/repos/${ref.owner}/${ref.repo}`,
      env,
      `${ref.fullName} metadata`
    );
    const out = {
      source: 'github_api',
      fullName: d.full_name,
      owner: ref.owner,
      name: d.name,
      htmlUrl: d.html_url,
      description: d.description || 'No description provided.',
      primaryLanguage: d.language || 'Unknown',
      stars: d.stargazers_count || 0,
      forks: d.forks_count || 0,
      openIssues: d.open_issues_count || 0,
      defaultBranch: d.default_branch || 'main',
      topics: d.topics || [],
      license: d.license?.spdx_id || d.license?.name || 'None',
      sizeKb: d.size || 0,
      updatedAt: d.updated_at || '',
      pushedAt: d.pushed_at || '',
    };
    if (args.includeLanguages !== false) {
      try {
        out.languages = await fetchGitHubJson(
          `https://api.github.com/repos/${ref.owner}/${ref.repo}/languages`,
          env,
          `${ref.fullName} languages`
        );
      } catch {
        out.languages = {};
      }
    }
    if (args.includeReadme !== false) {
      try {
        const rm = await getGitHubReadme({ repoUrl: ref.fullName, ref: out.defaultBranch }, env);
        out.readmeExcerpt = truncateText(rm.content, 3000);
      } catch {
        out.readmeExcerpt = '';
      }
    }
    return out;
  } catch (err) {
    if (isRateLimitError(err.message) && args.allowRateLimitContinue !== false) {
      return {
        source: 'github_rate_limited_stub',
        rateLimited: true,
        note: err.message,
        fullName: ref.fullName,
        owner: ref.owner,
        name: ref.repo,
        htmlUrl: `https://github.com/${ref.fullName}`,
        defaultBranch: ref.branch || 'main',
        description: 'REST API metadata unavailable due to rate limit; source files will still be read directly from raw.githubusercontent.com.',
      };
    }
    throw err;
  }
}

export async function getGitHubTree(args, env = {}) {
  const ref = parseGitHubRef(args.repoUrl);
  let branch = (args.branch && String(args.branch).trim()) || ref.branch || '';
  const subdir = (args.subdir && String(args.subdir).trim().replace(/^\/+|\/+$/g, '')) || (ref.kind === 'tree' && ref.path ? ref.path : '');

  try {
    if (!branch) {
      const meta = await fetchGitHubJson(
        `https://api.github.com/repos/${ref.owner}/${ref.repo}`,
        env,
        `${ref.fullName} default branch`
      );
      branch = meta.default_branch || 'main';
    }
    const treeResp = await fetchGitHubJson(
      `https://api.github.com/repos/${ref.owner}/${ref.repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
      env,
      `${ref.fullName} tree @ ${branch}`
    );
    const blobsOnly = args.includeBlobsOnly !== false;
    const maxEntries = Math.max(1, Math.min(MAX_TREE_ENTRIES, Number(args.maxEntries || 100)));
    const filtered = (treeResp.tree || []).filter((item) => {
      if (blobsOnly && item.type !== 'blob') return false;
      if (subdir && !item.path.startsWith(subdir + '/') && item.path !== subdir) return false;
      return true;
    });
    return {
      source: 'github_api',
      fullName: ref.fullName,
      branch,
      subdir: subdir || null,
      totalEntries: filtered.length,
      truncated: filtered.length > maxEntries || Boolean(treeResp.truncated),
      files: filtered.slice(0, maxEntries).map((item) => ({
        path: item.path,
        type: item.type,
        size: item.size || 0,
      })),
    };
  } catch (err) {
    if (isRateLimitError(err.message) && args.allowRateLimitContinue !== false) {
      return {
        source: 'github_rate_limited_stub',
        rateLimited: true,
        note: err.message,
        fullName: ref.fullName,
        branch: branch || 'main',
        subdir: subdir || null,
        totalEntries: 0,
        truncated: true,
        files: [],
      };
    }
    throw err;
  }
}

export async function getGitHubFile(args, env = {}) {
  const ref = parseGitHubRef(args.repoUrl);
  const relPath = String(args.path || (ref.kind === 'blob' ? ref.path : '') || '')
    .trim()
    .replace(/^\/+/, '');
  if (!relPath) throw new Error("Missing required argument 'path'.");
  if (relPath.includes('..') || relPath.includes('\\')) {
    throw new Error('Invalid file path (path traversal rejected).');
  }
  const targetRef = (args.ref && String(args.ref).trim()) || ref.branch || '';
  const maxBytes = Math.max(500, Math.min(MAX_FILE_BYTES, Number(args.maxBytes || DEFAULT_FILE_BYTES)));
  const hasToken = Boolean(env?.GITHUB_TOKEN && String(env.GITHUB_TOKEN).trim());

  // Use raw.githubusercontent.com CDN first for public repos without a token (no 60/hr API limit)
  if (!hasToken) {
    try {
      const raw = await fetchGitHubRawText(ref.owner, ref.repo, targetRef || 'HEAD', relPath);
      const truncated = raw.text.length > maxBytes;
      return {
        source: 'github_raw_cdn',
        fullName: ref.fullName,
        path: relPath,
        ref: targetRef || 'HEAD',
        size: raw.text.length,
        truncated,
        content: truncated ? `${raw.text.slice(0, maxBytes)}\n...[truncated]` : raw.text,
      };
    } catch (rawErr) {
      if (rawErr.status === 404) {
        throw new Error(
          `File '${relPath}' returned HTTP 404 in ${ref.fullName} (ref=${targetRef || 'HEAD'}). Use github_tree to verify the exact path and casing — do not guess 'src/' or 'README.md'.`
        );
      }
      // Fall through to REST API for non-404 issues (e.g. private repo / transient CDN error)
    }
  }

  const qs = targetRef ? `?ref=${encodeURIComponent(targetRef)}` : '';
  try {
    const data = await fetchGitHubJson(
      `https://api.github.com/repos/${ref.owner}/${ref.repo}/contents/${encodeRepoPath(relPath)}${qs}`,
      env,
      `${ref.fullName}/${relPath}`
    );
    if (Array.isArray(data)) {
      return {
        source: 'github_api_directory',
        fullName: ref.fullName,
        path: relPath,
        entries: data.map((e) => ({ name: e.name, path: e.path, type: e.type, size: e.size || 0 })),
      };
    }
    // Handle files >1 MB where Contents API omits inline base64 content
    if (!data.content && data.download_url) {
      const r = await fetch(data.download_url, { headers: { 'User-Agent': 'AgentForge/2.0' } });
      if (!r.ok) throw new Error(`Download URL failed HTTP ${r.status} for '${relPath}'.`);
      const text = await r.text();
      const truncated = text.length > maxBytes;
      return {
        source: 'github_download_url',
        fullName: ref.fullName,
        path: data.path,
        sha: data.sha,
        size: data.size || text.length,
        truncated,
        content: truncated ? `${text.slice(0, maxBytes)}\n...[truncated]` : text,
      };
    }
    if (data.encoding !== 'base64' || !data.content) {
      throw new Error(`File '${relPath}' could not be decoded as UTF-8 text (size=${data.size || 0}).`);
    }
    const decoded = decodeBase64Utf8(data.content);
    const truncated = decoded.length > maxBytes;
    return {
      source: 'github_api',
      fullName: ref.fullName,
      path: data.path,
      sha: data.sha,
      size: data.size,
      truncated,
      content: truncated ? `${decoded.slice(0, maxBytes)}\n...[truncated]` : decoded,
    };
  } catch (err) {
    if (isRateLimitError(err.message)) {
      const raw = await fetchGitHubRawText(ref.owner, ref.repo, targetRef || 'HEAD', relPath);
      const truncated = raw.text.length > maxBytes;
      return {
        source: 'github_raw_cdn',
        fullName: ref.fullName,
        path: relPath,
        ref: targetRef || 'HEAD',
        size: raw.text.length,
        truncated,
        content: truncated ? `${raw.text.slice(0, maxBytes)}\n...[truncated]` : raw.text,
      };
    }
    throw err;
  }
}

export async function getGitHubReadme(args, env = {}) {
  const ref = parseGitHubRef(args.repoUrl);
  const targetRef = (args.ref && String(args.ref).trim()) || ref.branch || 'HEAD';
  const maxBytes = Math.max(500, Math.min(MAX_FILE_BYTES, Number(args.maxBytes || 12_000)));

  // Try official API first if token exists, otherwise check common README casing on raw CDN
  const hasToken = Boolean(env?.GITHUB_TOKEN && String(env.GITHUB_TOKEN).trim());
  if (hasToken) {
    const qs = targetRef && targetRef !== 'HEAD' ? `?ref=${encodeURIComponent(targetRef)}` : '';
    const rm = await fetchGitHubJson(
      `https://api.github.com/repos/${ref.owner}/${ref.repo}/readme${qs}`,
      env,
      `${ref.fullName} readme`
    );
    const decoded = decodeBase64Utf8(rm.content);
    return {
      source: 'github_api',
      fullName: ref.fullName,
      path: rm.path,
      size: rm.size,
      truncated: decoded.length > maxBytes,
      content: decoded.length > maxBytes ? `${decoded.slice(0, maxBytes)}\n...[truncated]` : decoded,
    };
  }

  for (const candidate of ['README.md', 'ReadMe.txt', 'README.txt', 'README', 'readme.md']) {
    try {
      const raw = await fetchGitHubRawText(ref.owner, ref.repo, targetRef, candidate);
      return {
        source: 'github_raw_cdn',
        fullName: ref.fullName,
        path: candidate,
        size: raw.text.length,
        truncated: raw.text.length > maxBytes,
        content: raw.text.length > maxBytes ? `${raw.text.slice(0, maxBytes)}\n...[truncated]` : raw.text,
      };
    } catch (e) {
      if (e.status === 404) continue;
      throw e;
    }
  }
  throw new Error(`No README file found in ${ref.fullName} (tried README.md, ReadMe.txt, README.txt, README, readme.md).`);
}

export async function getGitHubCommits(args, env = {}) {
  const ref = parseGitHubRef(args.repoUrl);
  const perPage = Math.max(1, Math.min(30, Number(args.perPage || 10)));
  const qs = new URLSearchParams({ per_page: String(perPage) });
  if (args.ref || ref.branch) qs.set('sha', String(args.ref || ref.branch).trim());
  const list = await fetchGitHubJson(
    `https://api.github.com/repos/${ref.owner}/${ref.repo}/commits?${qs}`,
    env,
    `${ref.fullName} commits`
  );
  return {
    source: 'github_api',
    fullName: ref.fullName,
    count: list.length,
    commits: list.map((c) => ({
      sha: String(c.sha || '').slice(0, 7),
      message: String(c.commit?.message || '').split('\n')[0],
      author: c.commit?.author?.name || c.author?.login || 'unknown',
      date: c.commit?.author?.date || '',
    })),
  };
}

export async function getGitHubPullRequests(args, env = {}) {
  const ref = parseGitHubRef(args.repoUrl);
  const state = ['open', 'closed', 'all'].includes(String(args.state || 'open')) ? String(args.state || 'open') : 'open';
  const perPage = Math.max(1, Math.min(20, Number(args.perPage || 10)));
  const list = await fetchGitHubJson(
    `https://api.github.com/repos/${ref.owner}/${ref.repo}/pulls?state=${state}&per_page=${perPage}`,
    env,
    `${ref.fullName} pull requests`
  );
  return {
    source: 'github_api',
    fullName: ref.fullName,
    state,
    count: list.length,
    pullRequests: list.map((p) => ({
      number: p.number,
      title: p.title,
      state: p.state,
      author: p.user?.login || 'unknown',
      url: p.html_url,
      updatedAt: p.updated_at,
    })),
  };
}

export async function runGitHubDiagnostic(args, env = {}) {
  const ref = parseGitHubRef(args.repoUrl);
  const checks = {};

  try {
    const meta = await getGitHubRepoMetadata({ repoUrl: ref.fullName, includeReadme: false, includeLanguages: false, allowRateLimitContinue: false }, env);
    checks.metadata = { ok: true, source: meta.source, defaultBranch: meta.defaultBranch, stars: meta.stars, language: meta.primaryLanguage };
  } catch (e) {
    checks.metadata = { ok: false, error: e.message, rateLimited: isRateLimitError(e.message) };
  }

  const branch = checks.metadata.defaultBranch || ref.branch || 'main';
  try {
    const tree = await getGitHubTree({ repoUrl: ref.fullName, branch, maxEntries: 50, allowRateLimitContinue: false }, env);
    checks.tree = { ok: true, branch: tree.branch, totalEntries: tree.totalEntries, samplePaths: tree.files.slice(0, 10).map((f) => f.path) };
  } catch (e) {
    checks.tree = { ok: false, branch, error: e.message, rateLimited: isRateLimitError(e.message) };
  }

  try {
    const readme = await getGitHubReadme({ repoUrl: ref.fullName, ref: branch, maxBytes: 1200 }, env);
    checks.readme = { ok: true, source: readme.source, path: readme.path, size: readme.size };
  } catch (e) {
    checks.readme = { ok: false, error: e.message };
  }

  const targetFile = args.sampleFile || checks.tree?.samplePaths?.[0];
  if (targetFile) {
    try {
      const f = await getGitHubFile({ repoUrl: ref.fullName, path: targetFile, ref: branch, maxBytes: 1000 }, env);
      checks.sampleFile = { ok: true, source: f.source, path: f.path, size: f.size };
    } catch (e) {
      checks.sampleFile = { ok: false, path: targetFile, error: e.message };
    }
  }

  return {
    repository: ref.fullName,
    authenticated: Boolean(env?.GITHUB_TOKEN && String(env.GITHUB_TOKEN).trim()),
    healthy: Boolean(checks.metadata.ok || checks.readme.ok || checks.sampleFile?.ok),
    checks,
  };
}
