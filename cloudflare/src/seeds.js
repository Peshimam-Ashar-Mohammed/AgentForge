// Seeded agents, demonstration workflows, and 7 reusable workflow templates.

function uid() {
  return crypto.randomUUID();
}

function nowIso() {
  return new Date().toISOString();
}

export const WORKFLOW_TEMPLATES = [
  {
    id: 'tpl-github-audit',
    category: 'Engineering',
    name: 'GitHub Repository Audit',
    description: 'Discovers repo metadata, default branch, file tree, README, and key source file, then runs an evidence-grounded LLM audit.',
    defaultInput: { repo_url: 'https://github.com/Peshimam-Ashar-Mohammed/Filza-Interpreter', file_path: 'Interpreter.java' },
    steps: [
      { id: 'fetch_metadata', name: 'Fetch Metadata', type: 'TOOL_CALL', toolName: 'github_repo', config: { repoUrl: '{{input.repo_url}}', includeReadme: false, includeLanguages: true }, maxRetries: 0, requireApproval: false },
      { id: 'fetch_tree', name: 'Discover File Tree', type: 'TOOL_CALL', toolName: 'github_tree', config: { repoUrl: '{{input.repo_url}}', branch: '{{steps.fetch_metadata.output.defaultBranch}}', maxEntries: 80 }, maxRetries: 0, requireApproval: false },
      { id: 'fetch_readme', name: 'Read README', type: 'TOOL_CALL', toolName: 'github_readme', config: { repoUrl: '{{input.repo_url}}', maxBytes: 8000 }, maxRetries: 0, requireApproval: false },
      { id: 'fetch_file', name: 'Read Primary Source', type: 'TOOL_CALL', toolName: 'github_file', config: { repoUrl: '{{input.repo_url}}', path: '{{input.file_path}}', maxBytes: 18000 }, maxRetries: 0, requireApproval: false },
      { id: 'audit_llm', name: 'Analyze Implementation', type: 'LLM_PROMPT', prompt: 'Audit {{input.repo_url}} referencing actual retrieved files and methods. Highlight architecture, bugs, security risks, and concrete improvements.', config: {}, maxRetries: 1, requireApproval: false },
    ],
  },
  {
    id: 'tpl-code-review',
    category: 'Engineering',
    name: 'Focused Code Review',
    description: 'Reads a single GitHub file and produces a structured maintainability, correctness, and security review.',
    defaultInput: { repo_url: 'https://github.com/Peshimam-Ashar-Mohammed/Filza-Interpreter', file_path: 'Main.java' },
    steps: [
      { id: 'read_code', name: 'Read Target File', type: 'TOOL_CALL', toolName: 'github_file', config: { repoUrl: '{{input.repo_url}}', path: '{{input.file_path}}' }, maxRetries: 0, requireApproval: false },
      { id: 'review', name: 'Code Review Analysis', type: 'LLM_PROMPT', prompt: 'Perform a senior code review of {{input.file_path}}. List bugs, edge cases, readability improvements, and suggested test cases.', config: {}, maxRetries: 1, requireApproval: false },
    ],
  },
  {
    id: 'tpl-docs-gen',
    category: 'Documentation',
    name: 'Documentation Generator',
    description: 'Inspects repository tree and README, then drafts crisp developer onboarding documentation in Markdown.',
    defaultInput: { repo_url: 'https://github.com/Peshimam-Ashar-Mohammed/Filza-Interpreter' },
    steps: [
      { id: 'fetch_tree', name: 'Fetch File Tree', type: 'TOOL_CALL', toolName: 'github_tree', config: { repoUrl: '{{input.repo_url}}', maxEntries: 80 }, maxRetries: 0, requireApproval: false },
      { id: 'fetch_readme', name: 'Read Existing README', type: 'TOOL_CALL', toolName: 'github_readme', config: { repoUrl: '{{input.repo_url}}' }, maxRetries: 0, requireApproval: false },
      { id: 'draft_docs', name: 'Generate Markdown Docs', type: 'LLM_PROMPT', prompt: 'Write concise, accurate developer documentation for {{input.repo_url}} covering architecture, project layout, setup, and usage based strictly on retrieved files.', config: {}, maxRetries: 1, requireApproval: false },
    ],
  },
  {
    id: 'tpl-devops-incident',
    category: 'Operations',
    name: 'DevOps Incident Investigation',
    description: 'Validates endpoint URL, captures timestamp, analyzes incident notes, and pauses for human approval before logging escalation.',
    defaultInput: { service: 'payments-api', target_url: 'https://api.github.com/repos/spring-projects/spring-boot', symptoms: 'Elevated 5xx latency since 14:10 UTC' },
    steps: [
      { id: 'ts', name: 'Capture Incident Timestamp', type: 'TOOL_CALL', toolName: 'datetime', config: { operation: 'now', timezone: 'UTC' }, maxRetries: 0, requireApproval: false },
      { id: 'url_check', name: 'Validate Target URL', type: 'TOOL_CALL', toolName: 'url_validate', config: { url: '{{input.target_url}}' }, maxRetries: 0, requireApproval: false },
      { id: 'triage', name: 'Triage Root Cause', type: 'LLM_PROMPT', prompt: 'Analyze incident for {{input.service}} at {{steps.ts.output.iso}}. Symptoms: {{input.symptoms}}. Propose immediate mitigation, checks, and rollback criteria.', config: {}, maxRetries: 1, requireApproval: false },
      { id: 'approve_escalation', name: 'Approve Escalation', type: 'HUMAN_APPROVAL', config: {}, maxRetries: 0, requireApproval: true, description: 'Confirm escalation log for {{input.service}}?' },
      { id: 'log_incident', name: 'Log Escalation', type: 'TOOL_CALL', toolName: 'workflow_log', config: { level: 'WARN', tag: 'incident', message: 'Escalated {{input.service}} at {{steps.ts.output.iso}}' }, maxRetries: 0, requireApproval: false },
    ],
  },
  {
    id: 'tpl-csv-analysis',
    category: 'Data',
    name: 'CSV Data Analysis',
    description: 'Profiles CSV headers, types, null counts, and sample rows, then asks the LLM for concise insights.',
    defaultInput: { csv: 'service,latency_ms,error_rate\nauth,42,0.01\nbilling,210,0.04\nsearch,88,0.00' },
    steps: [
      { id: 'profile', name: 'Inspect & Profile CSV', type: 'TOOL_CALL', toolName: 'csv_inspect', config: { csv: '{{input.csv}}', sampleRows: 10 }, maxRetries: 0, requireApproval: false },
      { id: 'analyze', name: 'Analyze Dataset', type: 'LLM_PROMPT', prompt: 'Summarize key anomalies, trends, and next diagnostic steps from the profiled CSV dataset.', config: {}, maxRetries: 1, requireApproval: false },
    ],
  },
  {
    id: 'tpl-research-report',
    category: 'Research',
    name: 'Research & Report Generation',
    description: 'Synthesizes structured notes into an executive-ready Markdown brief with key findings and action items.',
    defaultInput: { topic: 'Durable workflow execution trade-offs', notes: 'Comparing PostgreSQL transactional tables vs Cloudflare Durable Objects vs Queues.' },
    steps: [
      { id: 'stats', name: 'Measure Input Scope', type: 'TOOL_CALL', toolName: 'text_json', config: { operation: 'stats', input: '{{input.notes}}' }, maxRetries: 0, requireApproval: false },
      { id: 'synthesize', name: 'Generate Research Brief', type: 'LLM_PROMPT', prompt: 'Produce a structured engineering brief on "{{input.topic}}" using these notes:\n{{input.notes}}', config: {}, maxRetries: 1, requireApproval: false },
    ],
  },
  {
    id: 'tpl-doc-processing',
    category: 'Data',
    name: 'Document Processing & Diff',
    description: 'Compares two document versions line-by-line and generates a concise executive changelog.',
    defaultInput: { before: 'Timeout: 30s\nMax retries: 1\nProvider: mock', after: 'Timeout: 45s\nMax retries: 2\nProvider: openai-compatible' },
    steps: [
      { id: 'diff', name: 'Compute Line Diff', type: 'TOOL_CALL', toolName: 'text_diff', config: { before: '{{input.before}}', after: '{{input.after}}' }, maxRetries: 0, requireApproval: false },
      { id: 'changelog', name: 'Summarize Changes', type: 'LLM_PROMPT', prompt: 'Write a crisp Markdown changelog summarizing the detected differences and operational impact.', config: {}, maxRetries: 1, requireApproval: false },
    ],
  },
];

export function createSeedState() {
  const ts = nowIso();
  const generalId = 'agent-general-autonomous';
  const analystId = 'agent-repo-analyst';
  const opsId = 'agent-ops-assistant';

  return {
    agents: [
      {
        id: generalId,
        name: 'General Autonomous Agent',
        description: 'Universal AI agent able to handle ANY custom task: research, coding, writing, math, data analysis, CSV/JSON transforms, diffs, GitHub inspection, and structured planning.',
        systemPrompt: 'You are AgentForge, a capable general-purpose autonomous AI agent. You can perform ANY task requested by the user — research, engineering, writing, analysis, math, data transformation, planning, debugging, or documentation. First determine if any registered tools can provide grounded evidence or exact calculations; invoke them dynamically and inspect their results before answering. When no tool is needed (e.g., creative writing, architecture design, coding, tutoring, strategy), answer directly with clear, thorough, well-structured Markdown. Never invent tool results or cite files/URLs you did not retrieve.',
        modelName: 'auto',
        maxSteps: 8,
        maxDurationSeconds: 90,
        maxRetries: 1,
        tokenBudget: 16000,
        allowedTools: [
          'web_research', 'calculator', 'unit_convert', 'datetime', 'http_get', 'url_validate',
          'text_json', 'text_diff', 'regex_extract', 'csv_inspect', 'json_transform', 'markdown_table',
          'github_repo', 'github_tree', 'github_file', 'github_readme', 'github_commits', 'github_pull_requests', 'github_diagnostic',
          'workflow_log',
        ],
        active: true,
        createdBy: 'system',
        createdAt: ts,
        updatedAt: ts,
      },
      {
        id: analystId,
        name: 'Repository Analyst',
        description: 'Inspects real GitHub repositories (metadata, tree, files, README, commits, PRs) and produces evidence-grounded engineering audits.',
        systemPrompt: 'You are a principal software architect performing a deep engineering audit. Use permitted GitHub tools to inspect exact paths from github_tree before calling github_file. Cite actual filenames, classes, and methods. Never invent findings.',
        modelName: 'auto',
        maxSteps: 6,
        maxDurationSeconds: 90,
        maxRetries: 1,
        tokenBudget: 14000,
        allowedTools: ['github_repo', 'github_tree', 'github_file', 'github_readme', 'github_commits', 'github_pull_requests', 'github_diagnostic', 'text_json', 'datetime', 'workflow_log'],
        active: true,
        createdBy: 'system',
        createdAt: ts,
        updatedAt: ts,
      },
      {
        id: opsId,
        name: 'Operations Assistant',
        description: 'Runs safe utility calculations, URL validation, CSV inspection, timestamp checks, and redacted logs.',
        systemPrompt: 'Validate all arguments, respect bounded execution limits, and ground answers in tool outputs.',
        modelName: 'auto',
        maxSteps: 5,
        maxDurationSeconds: 60,
        maxRetries: 1,
        tokenBudget: 6000,
        allowedTools: ['calculator', 'datetime', 'http_get', 'url_validate', 'csv_inspect', 'json_transform', 'text_json', 'text_diff', 'workflow_log'],
        active: true,
        createdBy: 'system',
        createdAt: ts,
        updatedAt: ts,
      },
    ],
    workflows: [
      {
        id: 'wf-filza-audit',
        name: 'Filza Interpreter — Deep Engineering Audit',
        description: 'Retrieves real repository metadata, file tree, Interpreter.java, Main.java, Value.java, ReadMe.txt, and First.flz from GitHub, then executes a real LLM deep engineering audit grounded in the retrieved source code.',
        triggerType: 'MANUAL',
        triggerConfig: {},
        defaultInput: { repo_url: 'https://github.com/Peshimam-Ashar-Mohammed/Filza-Interpreter' },
        status: 'ACTIVE',
        version: 2,
        demo: true,
        createdBy: 'system',
        createdAt: ts,
        updatedAt: ts,
        steps: [
          { id: 'fetch_metadata', name: 'Fetch Repository Metadata', type: 'TOOL_CALL', toolName: 'github_repo', config: { repoUrl: '{{input.repo_url}}', includeReadme: false, includeLanguages: true }, maxRetries: 0, requireApproval: false, description: 'Edge-cached metadata and default branch discovery.' },
          { id: 'fetch_tree', name: 'Fetch Repository File Tree', type: 'TOOL_CALL', toolName: 'github_tree', config: { repoUrl: '{{input.repo_url}}', branch: '{{steps.fetch_metadata.output.defaultBranch}}', maxEntries: 80, includeBlobsOnly: true }, maxRetries: 0, requireApproval: false, description: 'Lists actual repository file paths.' },
          { id: 'read_interpreter', name: 'Read Interpreter.java', type: 'TOOL_CALL', toolName: 'github_file', config: { repoUrl: '{{input.repo_url}}', path: 'Interpreter.java', maxBytes: 18000 }, maxRetries: 0, requireApproval: false, description: 'Reads actual Interpreter.java via raw CDN / API.' },
          { id: 'read_main', name: 'Read Main.java', type: 'TOOL_CALL', toolName: 'github_file', config: { repoUrl: '{{input.repo_url}}', path: 'Main.java', maxBytes: 10000 }, maxRetries: 0, requireApproval: false, description: 'Reads actual Main.java entrypoint.' },
          { id: 'read_value', name: 'Read Value.java', type: 'TOOL_CALL', toolName: 'github_file', config: { repoUrl: '{{input.repo_url}}', path: 'Value.java', maxBytes: 10000 }, maxRetries: 0, requireApproval: false, description: 'Reads actual Value.java runtime value class.' },
          { id: 'read_readme', name: 'Read README', type: 'TOOL_CALL', toolName: 'github_readme', config: { repoUrl: '{{input.repo_url}}', maxBytes: 8000 }, maxRetries: 0, requireApproval: false, description: 'Detects README.md / ReadMe.txt casing automatically.' },
          { id: 'read_sample', name: 'Read Sample Script (First.flz)', type: 'TOOL_CALL', toolName: 'github_file', config: { repoUrl: '{{input.repo_url}}', path: 'First.flz', maxBytes: 6000 }, maxRetries: 0, requireApproval: false, description: 'Reads sample Filza source file.' },
          { id: 'agent_audit', name: 'Agent Deep Code Review', type: 'AGENT_TASK', agentId: analystId, prompt: 'Perform a deep engineering audit of {{input.repo_url}}. Analyze language design, interpreter architecture, runtime values (Value.java), parsing & evaluation (Interpreter.java, Main.java), sample script (First.flz), documentation (ReadMe.txt), error handling, maintainability, testing gaps, and improvement opportunities. Cite actual filenames and methods only. Never invent findings.', config: {}, maxRetries: 1, requireApproval: false, description: 'Bounded evidence-grounded engineering review.' },
          { id: 'generate_report', name: 'Generate Structured Engineering Audit Report', type: 'REPORT_GENERATOR', prompt: 'Produce a structured JSON audit report with keys: title, executiveSummary, repository, metrics, techStack, keyFindings, recommendations, generatedAt. Base every finding strictly on the retrieved source code and prior review.', config: {}, maxRetries: 1, requireApproval: false, description: 'Validates and persists final JSON report (reuses agent synthesis to halve tokens).' },
          { id: 'audit_log', name: 'Log Audit Completion', type: 'TOOL_CALL', toolName: 'workflow_log', config: { level: 'INFO', tag: 'filza-audit', message: 'Completed engineering audit for {{input.repo_url}}' }, maxRetries: 0, requireApproval: false, description: 'Records redacted audit completion log.' },
        ],
      },
      {
        id: 'wf-approval-gate',
        name: 'Production Change Gate (Human Approval)',
        description: 'Calculates deployment cost with a safe parser and pauses for explicit human approval before proceeding.',
        triggerType: 'MANUAL',
        triggerConfig: {},
        defaultInput: { serviceName: 'billing-worker', instances: 4, hourlyRate: 0.19 },
        status: 'ACTIVE',
        version: 1,
        demo: false,
        createdBy: 'system',
        createdAt: ts,
        updatedAt: ts,
        steps: [
          { id: 'estimate_cost', name: 'Compute Deployment Budget', type: 'TOOL_CALL', toolName: 'calculator', config: { expression: '({{input.instances}} * {{input.hourlyRate}}) * 24 * 30', precision: 2 }, maxRetries: 0, requireApproval: false },
          { id: 'human_gate', name: 'Approve Production Change', type: 'HUMAN_APPROVAL', config: {}, maxRetries: 0, requireApproval: true, description: 'Approve projected cost ${{steps.estimate_cost.output.formatted}}/month for {{input.serviceName}}?' },
          { id: 'record_approval', name: 'Log Approved Action', type: 'TOOL_CALL', toolName: 'workflow_log', config: { level: 'INFO', tag: 'release-gate', message: 'Approved deployment for {{input.serviceName}} (${{steps.estimate_cost.output.formatted}}/mo).' }, maxRetries: 0, requireApproval: false },
        ],
      },
      {
        id: 'wf-branch-router',
        name: 'Conditional Triage Router (Branching)',
        description: 'Evaluates safe comparator condition ({{input.stars}} >= 1000) to route repositories between high-priority and standard queues.',
        triggerType: 'MANUAL',
        triggerConfig: {},
        defaultInput: { repo: 'spring-projects/spring-boot', stars: 12480 },
        status: 'ACTIVE',
        version: 1,
        demo: false,
        createdBy: 'system',
        createdAt: ts,
        updatedAt: ts,
        steps: [
          { id: 'check_priority', name: 'Evaluate Adoption Threshold', type: 'CONDITION', condition: '{{input.stars}} >= 1000', nextStepOnTrue: 'high_priority_log', nextStepOnFalse: 'standard_log', config: {}, maxRetries: 0, requireApproval: false },
          { id: 'high_priority_log', name: 'Log High-Priority Repository', type: 'TOOL_CALL', toolName: 'workflow_log', config: { level: 'INFO', tag: 'triage-high', message: 'High-priority repo {{input.repo}} ({{input.stars}} stars) routed to review.' }, maxRetries: 0, requireApproval: false },
          { id: 'finish_branch', name: 'End High-Priority Branch', type: 'CONDITION', condition: 'true', nextStepOnTrue: 'END', nextStepOnFalse: 'END', config: {}, maxRetries: 0, requireApproval: false },
          { id: 'standard_log', name: 'Log Standard Queue', type: 'TOOL_CALL', toolName: 'workflow_log', config: { level: 'INFO', tag: 'triage-standard', message: 'Repository {{input.repo}} ({{input.stars}} stars) queued for standard evaluation.' }, maxRetries: 0, requireApproval: false },
        ],
      },
    ],
    executions: [],
    steps: {},
    toolCalls: {},
    approvals: [],
    auditLogs: [
      { id: uid(), actor: 'system', action: 'EDGE_INITIALIZED', resourceType: 'SYSTEM', resourceId: 'cloudflare-workers-v2', detailsJson: '{}', createdAt: ts },
    ],
  };
}
