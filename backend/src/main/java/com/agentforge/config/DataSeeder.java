package com.agentforge.config;

import com.agentforge.domain.*;
import com.agentforge.engine.WorkflowStepDef;
import com.agentforge.repository.AgentDefinitionRepository;
import com.agentforge.repository.AuditLogRepository;
import com.agentforge.repository.UserRepository;
import com.agentforge.repository.WorkflowRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.CommandLineRunner;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Map;

@Component
public class DataSeeder implements CommandLineRunner {

    private static final Logger log = LoggerFactory.getLogger(DataSeeder.class);

    private final AppProperties properties;
    private final UserRepository userRepository;
    private final AgentDefinitionRepository agentRepository;
    private final WorkflowRepository workflowRepository;
    private final AuditLogRepository auditLogRepository;
    private final PasswordEncoder passwordEncoder;
    private final ObjectMapper objectMapper;

    public DataSeeder(AppProperties properties,
                      UserRepository userRepository,
                      AgentDefinitionRepository agentRepository,
                      WorkflowRepository workflowRepository,
                      AuditLogRepository auditLogRepository,
                      PasswordEncoder passwordEncoder,
                      ObjectMapper objectMapper) {
        this.properties = properties;
        this.userRepository = userRepository;
        this.agentRepository = agentRepository;
        this.workflowRepository = workflowRepository;
        this.auditLogRepository = auditLogRepository;
        this.passwordEncoder = passwordEncoder;
        this.objectMapper = objectMapper;
    }

    @Override
    public void run(String... args) throws Exception {
        if (properties.getSecurity().isSeedDemoAdmin()) {
            String email = properties.getSecurity().getDemoAdminEmail();
            if (!userRepository.existsByEmailIgnoreCase(email)) {
                User admin = new User();
                admin.setEmail(email);
                admin.setDisplayName("Admin Engineer");
                admin.setPasswordHash(passwordEncoder.encode(properties.getSecurity().getDemoAdminPassword()));
                admin.setRole(Enums.UserRole.ADMIN);
                admin.setActive(true);
                userRepository.save(admin);
                log.info("Seeded demo admin user: {}", email);
            }
        }

        AgentDefinition analyst = agentRepository.findByNameIgnoreCase("Repository Analyst").orElseGet(() -> {
            AgentDefinition a = new AgentDefinition();
            a.setName("Repository Analyst");
            a.setDescription("Researches public GitHub repositories, analyzes metadata, and prepares concise engineering briefs.");
            a.setSystemPrompt("You are a senior software architect evaluating open-source repositories. Use registered tools to gather factual metadata before summarizing.");
            a.setModelName("auto");
            a.setMaxSteps(8);
            a.setMaxDurationSeconds(90);
            a.setMaxRetries(2);
            a.setTokenBudget(16000);
            a.setAllowedToolsJson("[\"github_repo\",\"github_tree\",\"github_file\",\"github_commits\",\"text_json\",\"datetime\",\"workflow_log\"]");
            a.setCreatedBy("system");
            return agentRepository.save(a);
        });

        if (!agentRepository.existsByNameIgnoreCase("Operations Assistant")) {
            AgentDefinition ops = new AgentDefinition();
            ops.setName("Operations Assistant");
            ops.setDescription("Runs safe utility calculations, timestamp checks, allowlisted HTTP health probes, and structured logs.");
            ops.setSystemPrompt("You are an operations automation agent. Validate all tool arguments, respect bounded execution limits, and log milestones.");
            ops.setModelName("auto");
            ops.setMaxSteps(5);
            ops.setMaxDurationSeconds(60);
            ops.setMaxRetries(1);
            ops.setTokenBudget(4000);
            ops.setAllowedToolsJson("[\"calculator\",\"datetime\",\"http_get\",\"text_json\",\"workflow_log\"]");
            ops.setCreatedBy("system");
            agentRepository.save(ops);
        }

        if (workflowRepository.count() == 0) {
            seedGitHubDemoWorkflow(analyst.getId());
            seedApprovalDemoWorkflow();
            auditLogRepository.save(new AuditLog(
                    "system", "SEED_INITIALIZED", "SYSTEM", "bootstrap",
                    "{\"message\":\"Seeded default agents and demonstration workflows.\"}"
            ));
        }

        boolean hasBranchDemo = workflowRepository.findAll().stream()
                .anyMatch(w -> w.getName().contains("Conditional Triage"));
        if (!hasBranchDemo) {
            seedConditionalBranchingWorkflow();
        }

        boolean hasFilzaAudit = workflowRepository.findAll().stream()
                .anyMatch(w -> w.getName().contains("Filza Interpreter"));
        if (!hasFilzaAudit) {
            seedFilzaAuditWorkflow(analyst.getId());
        }
    }

    private void seedGitHubDemoWorkflow(String analystAgentId) throws Exception {
        List<WorkflowStepDef> steps = List.of(
                new WorkflowStepDef(
                        "fetch_repo",
                        "Fetch GitHub Metadata",
                        Enums.StepType.TOOL_CALL,
                        "github_repo",
                        null,
                        null,
                        Map.of(
                                "repoUrl", "{{input.repoUrl}}",
                                "includeReadme", true,
                                "includeLanguages", true
                        ),
                        2,
                        false,
                        "Calls the official GitHub REST API to retrieve repository metadata, language breakdown, and README excerpt."
                ),
                new WorkflowStepDef(
                        "timestamp",
                        "Record Analysis Timestamp",
                        Enums.StepType.TOOL_CALL,
                        "datetime",
                        null,
                        null,
                        Map.of("operation", "now", "timezone", "UTC"),
                        1,
                        false,
                        "Captures UTC execution timestamp for report provenance."
                ),
                new WorkflowStepDef(
                        "agent_review",
                        "Agent Findings Review",
                        Enums.StepType.AGENT_TASK,
                        null,
                        analystAgentId,
                        "Inspect repository {{steps.fetch_repo.output.fullName}} ({{steps.fetch_repo.output.primaryLanguage}}, {{steps.fetch_repo.output.stars}} stars) and prepare engineering observations.",
                        Map.of(),
                        1,
                        false,
                        "Runs bounded Repository Analyst agent loop to inspect evidence and log milestones."
                ),
                new WorkflowStepDef(
                        "summarize_findings",
                        "Synthesize Executive Summary",
                        Enums.StepType.LLM_PROMPT,
                        null,
                        null,
                        "Summarize the technical profile, adoption signals, and maintenance posture for {{steps.fetch_repo.output.fullName}}.",
                        Map.of(),
                        1,
                        false,
                        "Asks the configured LLM provider (or deterministic mock provider) to summarize findings."
                ),
                new WorkflowStepDef(
                        "generate_report",
                        "Generate Structured Project Report",
                        Enums.StepType.REPORT_GENERATOR,
                        null,
                        null,
                        "Generate a validated JSON project report for {{steps.fetch_repo.output.fullName}} including metrics, tech stack, key findings, and recommendations.",
                        Map.of(),
                        1,
                        false,
                        "Validates structured JSON schema and persists the final report on the execution record."
                ),
                new WorkflowStepDef(
                        "audit_log",
                        "Log Report Completion",
                        Enums.StepType.TOOL_CALL,
                        "workflow_log",
                        null,
                        null,
                        Map.of(
                                "level", "INFO",
                                "tag", "github-demo",
                                "message", "Structured report generated for {{steps.fetch_repo.output.fullName}} at {{steps.timestamp.output.iso}}"
                        ),
                        0,
                        false,
                        "Writes structured completion record to execution logs."
                )
        );

        Workflow wf = new Workflow();
        wf.setName("Research my GitHub repository and generate a project report");
        wf.setDescription("End-to-end demonstration workflow: retrieves GitHub repository metadata, runs a bounded AI agent review, summarizes findings, validates a structured JSON report, and logs completion.");
        wf.setTriggerType(Enums.TriggerType.MANUAL);
        wf.setTriggerConfigJson("{}");
        wf.setStepsJson(objectMapper.writeValueAsString(steps));
        wf.setDefaultInputJson("{\"repoUrl\":\"https://github.com/spring-projects/spring-boot\"}");
        wf.setStatus(Enums.WorkflowStatus.ACTIVE);
        wf.setDemo(true);
        wf.setCreatedBy("system");
        workflowRepository.save(wf);
    }

    private void seedApprovalDemoWorkflow() throws Exception {
        List<WorkflowStepDef> steps = List.of(
                new WorkflowStepDef(
                        "estimate_cost",
                        "Compute Deployment Budget",
                        Enums.StepType.TOOL_CALL,
                        "calculator",
                        null,
                        null,
                        Map.of("expression", "({{input.instances}} * {{input.hourlyRate}}) * 24 * 30", "precision", 2),
                        1,
                        false,
                        "Calculates projected 30-day infrastructure cost before requesting approval."
                ),
                new WorkflowStepDef(
                        "human_gate",
                        "Approve Production Change",
                        Enums.StepType.HUMAN_APPROVAL,
                        null,
                        null,
                        null,
                        Map.of(),
                        0,
                        true,
                        "Pause execution until an operator approves projected cost ${{steps.estimate_cost.output.formatted}}/month for {{input.serviceName}}."
                ),
                new WorkflowStepDef(
                        "record_approval",
                        "Log Approved Action",
                        Enums.StepType.TOOL_CALL,
                        "workflow_log",
                        null,
                        null,
                        Map.of(
                                "level", "INFO",
                                "tag", "release-gate",
                                "message", "Approved deployment for {{input.serviceName}} (estimated ${{steps.estimate_cost.output.formatted}}/mo)."
                        ),
                        0,
                        false,
                        "Emits structured audit confirmation after approval is granted."
                )
        );

        Workflow wf = new Workflow();
        wf.setName("Production Change Gate (Human Approval)");
        wf.setDescription("Demonstrates bounded execution pausing for explicit human approval before proceeding with sensitive or consequential actions.");
        wf.setTriggerType(Enums.TriggerType.MANUAL);
        wf.setTriggerConfigJson("{}");
        wf.setStepsJson(objectMapper.writeValueAsString(steps));
        wf.setDefaultInputJson("{\"serviceName\":\"billing-worker\",\"instances\":4,\"hourlyRate\":0.19}");
        wf.setStatus(Enums.WorkflowStatus.ACTIVE);
        wf.setDemo(false);
        wf.setCreatedBy("system");
        workflowRepository.save(wf);
    }

    private void seedConditionalBranchingWorkflow() throws Exception {
        List<WorkflowStepDef> steps = List.of(
                new WorkflowStepDef(
                        "check_priority",
                        "Evaluate Adoption Threshold",
                        Enums.StepType.CONDITION,
                        null,
                        null,
                        null,
                        Map.of(),
                        0,
                        false,
                        "Branches to high-priority triage when stars >= 1000, otherwise standard queue.",
                        "{{input.stars}} >= 1000",
                        "high_priority_log",
                        "standard_log"
                ),
                new WorkflowStepDef(
                        "high_priority_log",
                        "Log High-Priority Repository",
                        Enums.StepType.TOOL_CALL,
                        "workflow_log",
                        null,
                        null,
                        Map.of(
                                "level", "INFO",
                                "tag", "triage-high",
                                "message", "High-priority repo {{input.repo}} ({{input.stars}} stars) routed to architecture review."
                        ),
                        0,
                        false,
                        "Runs when condition evaluates true."
                ),
                new WorkflowStepDef(
                        "finish_branch",
                        "End High-Priority Branch",
                        Enums.StepType.CONDITION,
                        null,
                        null,
                        null,
                        Map.of(),
                        0,
                        false,
                        "Terminates execution after high-priority branch completes.",
                        "true",
                        "END",
                        "END"
                ),
                new WorkflowStepDef(
                        "standard_log",
                        "Log Standard Queue",
                        Enums.StepType.TOOL_CALL,
                        "workflow_log",
                        null,
                        null,
                        Map.of(
                                "level", "INFO",
                                "tag", "triage-standard",
                                "message", "Repository {{input.repo}} ({{input.stars}} stars) queued for standard evaluation."
                        ),
                        0,
                        false,
                        "Runs when condition evaluates false."
                )
        );

        Workflow wf = new Workflow();
        wf.setName("Conditional Triage Router (Branching)");
        wf.setDescription("Demonstrates safe conditional branching (no eval): routes repositories to high-priority or standard triage based on star threshold.");
        wf.setTriggerType(Enums.TriggerType.MANUAL);
        wf.setTriggerConfigJson("{}");
        wf.setStepsJson(objectMapper.writeValueAsString(steps));
        wf.setDefaultInputJson("{\"repo\":\"spring-projects/spring-boot\",\"stars\":12480}");
        wf.setStatus(Enums.WorkflowStatus.ACTIVE);
        wf.setDemo(false);
        wf.setCreatedBy("system");
        workflowRepository.save(wf);
    }

    private void seedFilzaAuditWorkflow(String analystAgentId) throws Exception {
        List<WorkflowStepDef> steps = List.of(
                new WorkflowStepDef("fetch_metadata", "Fetch Repository Metadata", Enums.StepType.TOOL_CALL, "github_repo", null, null,
                        Map.of("repoUrl", "{{input.repo_url}}", "includeReadme", true, "includeLanguages", true), 1, false,
                        "Retrieves metadata, stars, branch, and languages via the official GitHub REST API."),
                new WorkflowStepDef("fetch_tree", "Fetch Repository File Tree", Enums.StepType.TOOL_CALL, "github_tree", null, null,
                        Map.of("repoUrl", "{{input.repo_url}}", "maxEntries", 100, "includeBlobsOnly", true), 1, false,
                        "Lists actual repository files via GitHub Git Trees API."),
                new WorkflowStepDef("read_interpreter", "Read Interpreter.java", Enums.StepType.TOOL_CALL, "github_file", null, null,
                        Map.of("repoUrl", "{{input.repo_url}}", "path", "Interpreter.java", "maxBytes", 30000), 1, false,
                        "Reads actual Interpreter.java source code."),
                new WorkflowStepDef("read_main", "Read Main.java", Enums.StepType.TOOL_CALL, "github_file", null, null,
                        Map.of("repoUrl", "{{input.repo_url}}", "path", "Main.java", "maxBytes", 15000), 1, false,
                        "Reads actual Main.java entrypoint."),
                new WorkflowStepDef("read_value", "Read Value.java", Enums.StepType.TOOL_CALL, "github_file", null, null,
                        Map.of("repoUrl", "{{input.repo_url}}", "path", "Value.java", "maxBytes", 15000), 1, false,
                        "Reads actual Value.java runtime value representation."),
                new WorkflowStepDef("read_readme", "Read ReadMe.txt", Enums.StepType.TOOL_CALL, "github_file", null, null,
                        Map.of("repoUrl", "{{input.repo_url}}", "path", "ReadMe.txt", "maxBytes", 12000), 1, false,
                        "Reads repository documentation."),
                new WorkflowStepDef("read_sample", "Read Sample Script (First.flz)", Enums.StepType.TOOL_CALL, "github_file", null, null,
                        Map.of("repoUrl", "{{input.repo_url}}", "path", "First.flz", "maxBytes", 8000), 1, false,
                        "Reads sample Filza source file."),
                new WorkflowStepDef("agent_audit", "Agent Deep Code Review", Enums.StepType.AGENT_TASK, null, analystAgentId,
                        "Perform a deep engineering review of {{steps.fetch_metadata.output.fullName}} ({{input.repo_url}}). Examine language design, interpreter architecture, runtime values (Value.java), parsing and evaluation (Interpreter.java, Main.java), sample script (First.flz), documentation (ReadMe.txt), error handling, maintainability, testing gaps, and improvement opportunities. Reference actual filenames and methods only.",
                        Map.of(), 1, false, "Bounded tool-assisted agent analysis grounded in actual retrieved source code."),
                new WorkflowStepDef("generate_report", "Generate Structured Engineering Audit Report", Enums.StepType.REPORT_GENERATOR, null, null,
                        "Using ONLY retrieved source code and agent analysis for {{steps.fetch_metadata.output.fullName}}, produce a structured JSON audit report with title, executiveSummary, repository, metrics, techStack, keyFindings, recommendations, and generatedAt.",
                        Map.of(), 1, false, "Generates and validates the final engineering audit report."),
                new WorkflowStepDef("audit_log", "Log Audit Completion", Enums.StepType.TOOL_CALL, "workflow_log", null, null,
                        Map.of("level", "INFO", "tag", "filza-audit", "message", "Completed audit for {{steps.fetch_metadata.output.fullName}}"), 0, false,
                        "Records structured completion log.")
        );

        Workflow wf = new Workflow();
        wf.setName("Filza Interpreter — Deep Engineering Audit");
        wf.setDescription("Retrieves real repository metadata, file tree, Interpreter.java, Main.java, Value.java, ReadMe.txt, and First.flz from GitHub, then executes a real LLM engineering audit grounded in the source code.");
        wf.setTriggerType(Enums.TriggerType.MANUAL);
        wf.setTriggerConfigJson("{}");
        wf.setStepsJson(objectMapper.writeValueAsString(steps));
        wf.setDefaultInputJson("{\"repo_url\":\"https://github.com/Peshimam-Ashar-Mohammed/Filza-Interpreter\"}");
        wf.setStatus(Enums.WorkflowStatus.ACTIVE);
        wf.setDemo(false);
        wf.setCreatedBy("system");
        workflowRepository.save(wf);
    }
}
