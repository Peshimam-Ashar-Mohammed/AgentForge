package com.agentforge.engine;

import com.agentforge.domain.*;
import com.agentforge.llm.LlmModels.*;
import com.agentforge.llm.LlmProviderRouter;
import com.agentforge.repository.*;
import com.agentforge.tool.ToolModels.ToolResult;
import com.agentforge.tool.ToolRegistry;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@Service
public class WorkflowExecutionEngine {

    private static final Logger log = LoggerFactory.getLogger(WorkflowExecutionEngine.class);
    private static final Pattern TEMPLATE_PATTERN = Pattern.compile("\\{\\{\\s*([a-zA-Z0-9_.-]+)\\s*}}");

    private final WorkflowRepository workflowRepository;
    private final WorkflowExecutionRepository executionRepository;
    private final ExecutionStepRepository stepRepository;
    private final ToolCallRecordRepository toolCallRepository;
    private final ApprovalRequestRepository approvalRepository;
    private final AgentDefinitionRepository agentRepository;
    private final AuditLogRepository auditLogRepository;
    private final ToolRegistry toolRegistry;
    private final LlmProviderRouter llmProviderRouter;
    private final AgentExecutor agentExecutor;
    private final ObjectMapper objectMapper;

    private final ExecutorService executor = Executors.newFixedThreadPool(4);

    public WorkflowExecutionEngine(WorkflowRepository workflowRepository,
                                   WorkflowExecutionRepository executionRepository,
                                   ExecutionStepRepository stepRepository,
                                   ToolCallRecordRepository toolCallRepository,
                                   ApprovalRequestRepository approvalRepository,
                                   AgentDefinitionRepository agentRepository,
                                   AuditLogRepository auditLogRepository,
                                   ToolRegistry toolRegistry,
                                   LlmProviderRouter llmProviderRouter,
                                   AgentExecutor agentExecutor,
                                   ObjectMapper objectMapper) {
        this.workflowRepository = workflowRepository;
        this.executionRepository = executionRepository;
        this.stepRepository = stepRepository;
        this.toolCallRepository = toolCallRepository;
        this.approvalRepository = approvalRepository;
        this.agentRepository = agentRepository;
        this.auditLogRepository = auditLogRepository;
        this.toolRegistry = toolRegistry;
        this.llmProviderRouter = llmProviderRouter;
        this.agentExecutor = agentExecutor;
        this.objectMapper = objectMapper;
    }

    public WorkflowExecution startExecution(Workflow workflow, Map<String, Object> input, String triggeredBy, boolean async) {
        List<WorkflowStepDef> steps = parseSteps(workflow.getStepsJson());
        if (steps.isEmpty()) {
            throw new IllegalArgumentException("Workflow has no steps configured.");
        }

        WorkflowExecution exec = new WorkflowExecution();
        exec.setWorkflowId(workflow.getId());
        exec.setWorkflowName(workflow.getName());
        exec.setStatus(Enums.ExecutionStatus.PENDING);
        exec.setCurrentStepIndex(0);
        exec.setCurrentStepId(steps.get(0).id());
        exec.setInputJson(toJson(input == null ? Map.of() : input));
        exec.setTriggeredBy(triggeredBy);
        exec.setLlmProvider(llmProviderRouter.resolve().name());
        exec.setStartedAt(Instant.now());
        exec = executionRepository.save(exec);

        for (int i = 0; i < steps.size(); i++) {
            WorkflowStepDef def = steps.get(i);
            ExecutionStep step = new ExecutionStep();
            step.setExecutionId(exec.getId());
            step.setStepId(def.id());
            step.setStepName(def.name());
            step.setStepType(def.type());
            step.setStepOrder(i);
            step.setStatus(Enums.StepStatus.PENDING);
            step.setMaxRetries(def.effectiveMaxRetries());
            stepRepository.save(step);
        }

        auditLogRepository.save(new AuditLog(
                triggeredBy, "EXECUTION_STARTED", "WORKFLOW_EXECUTION", exec.getId(),
                toJson(Map.of("workflowId", workflow.getId(), "workflowName", workflow.getName()))
        ));

        String executionId = exec.getId();
        if (async) {
            executor.submit(() -> runLoop(executionId, 0));
        } else {
            runLoop(executionId, 0);
        }
        return executionRepository.findById(executionId).orElse(exec);
    }

    public WorkflowExecution resumeAfterApproval(String executionId, boolean approved, String actor, String note) {
        WorkflowExecution exec = executionRepository.findById(executionId)
                .orElseThrow(() -> new IllegalArgumentException("Execution not found: " + executionId));
        if (exec.getStatus() != Enums.ExecutionStatus.AWAITING_APPROVAL) {
            throw new IllegalStateException("Execution is not awaiting approval.");
        }

        int pausedIdx = exec.getCurrentStepIndex();
        ExecutionStep pausedStep = stepRepository.findByExecutionIdOrderByStepOrderAsc(executionId)
                .stream().filter(s -> s.getStepOrder() == pausedIdx).findFirst().orElse(null);

        if (!approved) {
            if (pausedStep != null) {
                pausedStep.setStatus(Enums.StepStatus.FAILED);
                pausedStep.setErrorMessage("Approval rejected by " + actor + (note != null && !note.isBlank() ? ": " + note : ""));
                pausedStep.setFinishedAt(Instant.now());
                stepRepository.save(pausedStep);
            }
            exec.setStatus(Enums.ExecutionStatus.CANCELLED);
            exec.setErrorMessage("Workflow halted: human approval rejected by " + actor);
            exec.setFinishedAt(Instant.now());
            exec.setTotalDurationMs(Duration.between(exec.getStartedAt(), exec.getFinishedAt()).toMillis());
            executionRepository.save(exec);
            auditLogRepository.save(new AuditLog(actor, "APPROVAL_REJECTED", "WORKFLOW_EXECUTION", executionId,
                    toJson(Map.of("note", note == null ? "" : note))));
            return exec;
        }

        if (pausedStep != null) {
            pausedStep.setStatus(Enums.StepStatus.COMPLETED);
            pausedStep.setOutputJson(toJson(Map.of("approved", true, "approvedBy", actor, "note", note == null ? "" : note)));
            pausedStep.setFinishedAt(Instant.now());
            stepRepository.save(pausedStep);
        }

        auditLogRepository.save(new AuditLog(actor, "APPROVAL_GRANTED", "WORKFLOW_EXECUTION", executionId,
                toJson(Map.of("note", note == null ? "" : note))));

        exec.setStatus(Enums.ExecutionStatus.RUNNING);
        exec.setCurrentStepIndex(pausedIdx + 1);
        executionRepository.save(exec);

        runLoop(executionId, pausedIdx + 1);
        return executionRepository.findById(executionId).orElse(exec);
    }

    public void runLoop(String executionId, int startIndex) {
        WorkflowExecution exec = executionRepository.findById(executionId).orElse(null);
        if (exec == null) return;
        Workflow workflow = workflowRepository.findById(exec.getWorkflowId()).orElse(null);
        if (workflow == null) {
            failExecution(exec, "Workflow definition no longer exists.");
            return;
        }

        List<WorkflowStepDef> steps = parseSteps(workflow.getStepsJson());
        List<ExecutionStep> stepEntities = stepRepository.findByExecutionIdOrderByStepOrderAsc(executionId);
        Map<String, Object> inputMap = parseMap(exec.getInputJson());
        Map<String, Map<String, Object>> stepOutputs = hydrateCompletedOutputs(stepEntities);

        exec.setStatus(Enums.ExecutionStatus.RUNNING);
        executionRepository.save(exec);

        int totalTokens = exec.getTotalTokens();
        boolean usedMockAi = false;
        Map<String, Object> lastOutput = stepOutputs.isEmpty() ? Map.of() :
                stepEntities.stream()
                        .filter(s -> s.getStepOrder() < startIndex && s.getOutputJson() != null)
                        .reduce((a, b) -> b)
                        .map(s -> parseMap(s.getOutputJson()))
                        .orElse(Map.of());

        for (int i = startIndex; i < steps.size(); i++) {
            exec = executionRepository.findById(executionId).orElse(exec);
            if (exec.isCancelRequested()) {
                exec.setStatus(Enums.ExecutionStatus.CANCELLED);
                exec.setErrorMessage("Cancelled by user request.");
                exec.setFinishedAt(Instant.now());
                exec.setTotalDurationMs(Duration.between(exec.getStartedAt(), exec.getFinishedAt()).toMillis());
                executionRepository.save(exec);
                markRemainingCancelled(stepEntities, i);
                return;
            }

            WorkflowStepDef def = steps.get(i);
            ExecutionStep stepEntity = stepEntities.get(i);

            exec.setCurrentStepIndex(i);
            exec.setCurrentStepId(def.id());
            executionRepository.save(exec);

            if (def.type() == Enums.StepType.HUMAN_APPROVAL || def.requireApproval()) {
                String summary = def.description() != null && !def.description().isBlank()
                        ? interpolateString(def.description(), inputMap, stepOutputs)
                        : "Approval required before continuing past step '" + def.name() + "'";
                stepEntity.setStatus(Enums.StepStatus.AWAITING_APPROVAL);
                stepEntity.setStartedAt(Instant.now());
                stepEntity.setInputJson(toJson(Map.of("summary", summary)));
                stepRepository.save(stepEntity);

                ApprovalRequest req = new ApprovalRequest();
                req.setExecutionId(executionId);
                req.setStepId(def.id());
                req.setStepName(def.name());
                req.setActionSummary(summary);
                req.setPayloadJson(toJson(lastOutput));
                req.setStatus(Enums.ApprovalStatus.PENDING);
                req.setRequestedBy(exec.getTriggeredBy());
                approvalRepository.save(req);

                exec.setStatus(Enums.ExecutionStatus.AWAITING_APPROVAL);
                exec.setTotalTokens(totalTokens);
                executionRepository.save(exec);
                auditLogRepository.save(new AuditLog("engine", "APPROVAL_REQUESTED", "APPROVAL", req.getId(),
                        toJson(Map.of("executionId", executionId, "stepId", def.id()))));
                return;
            }

            stepEntity.setStatus(Enums.StepStatus.RUNNING);
            stepEntity.setStartedAt(Instant.now());
            stepRepository.save(stepEntity);

            Map<String, Object> resolvedConfig = interpolateMap(def.safeConfig(), inputMap, stepOutputs);
            Map<String, Object> stepInputLog = buildStepInputRecord(def, resolvedConfig, inputMap, stepOutputs);
            stepEntity.setInputJson(toJson(stepInputLog));

            int maxAttempts = 1 + def.effectiveMaxRetries();
            Exception lastError = null;
            boolean succeeded = false;
            Map<String, Object> stepOutput = Map.of();
            int stepTokens = 0;

            long stepStart = System.nanoTime();
            for (int attempt = 1; attempt <= maxAttempts; attempt++) {
                stepEntity.setAttemptCount(attempt);
                stepRepository.save(stepEntity);
                try {
                    StepExecOutcome outcome = executeSingleStep(executionId, def, resolvedConfig, inputMap, stepOutputs, lastOutput);
                    stepOutput = outcome.output();
                    stepTokens += outcome.tokensUsed();
                    succeeded = true;
                    break;
                } catch (Exception e) {
                    lastError = e;
                    log.warn("Step '{}' attempt {}/{} failed: {}", def.id(), attempt, maxAttempts, e.getMessage());
                    if (attempt < maxAttempts) {
                        try {
                            Thread.sleep(150L * attempt);
                        } catch (InterruptedException ie) {
                            Thread.currentThread().interrupt();
                            break;
                        }
                    }
                }
            }

            long stepDurationMs = Math.max(0, (System.nanoTime() - stepStart) / 1_000_000L);
            stepEntity.setDurationMs(stepDurationMs);
            stepEntity.setTokensUsed(stepTokens);
            stepEntity.setFinishedAt(Instant.now());
            totalTokens += stepTokens;

            if (!succeeded) {
                String msg = lastError == null ? "Step execution failed" : lastError.getMessage();
                stepEntity.setStatus(Enums.StepStatus.FAILED);
                stepEntity.setErrorMessage(msg);
                stepRepository.save(stepEntity);
                markRemainingCancelled(stepEntities, i + 1);
                exec.setTotalTokens(totalTokens);
                failExecution(exec, "Step '" + def.name() + "' failed: " + msg);
                return;
            }

            stepEntity.setStatus(Enums.StepStatus.COMPLETED);
            stepEntity.setOutputJson(toJson(stepOutput));
            stepRepository.save(stepEntity);

            stepOutputs.put(def.id(), stepOutput);
            lastOutput = stepOutput;
            if (Boolean.TRUE.equals(stepOutput.get("mockMode"))
                    || "mock".equalsIgnoreCase(String.valueOf(stepOutput.getOrDefault("provider", "")))) {
                usedMockAi = true;
            }

            if (def.type() == Enums.StepType.REPORT_GENERATOR && stepOutput.containsKey("report")) {
                exec.setReportJson(toJson(stepOutput.get("report")));
            }
            exec.setTotalTokens(totalTokens);
            executionRepository.save(exec);

            // Handle conditional branching jump
            if (def.type() == Enums.StepType.CONDITION) {
                boolean matched = Boolean.TRUE.equals(stepOutput.get("matched"));
                String targetId = matched ? def.nextStepOnTrue() : def.nextStepOnFalse();
                if (targetId != null && !targetId.isBlank()) {
                    if ("END".equalsIgnoreCase(targetId.trim())) {
                        markRemainingCancelled(stepEntities, i + 1);
                        break;
                    }
                    int targetIdx = findStepIndex(steps, targetId.trim());
                    if (targetIdx > i) {
                        for (int skip = i + 1; skip < targetIdx; skip++) {
                            ExecutionStep skipped = stepEntities.get(skip);
                            if (skipped.getStatus() == Enums.StepStatus.PENDING) {
                                skipped.setStatus(Enums.StepStatus.SKIPPED);
                                stepRepository.save(skipped);
                            }
                        }
                        i = targetIdx - 1; // loop increments by 1
                    }
                }
            }
        }

        exec.setStatus(usedMockAi ? Enums.ExecutionStatus.COMPLETED_MOCK : Enums.ExecutionStatus.COMPLETED);
        exec.setOutputJson(toJson(lastOutput));
        exec.setFinishedAt(Instant.now());
        exec.setTotalTokens(totalTokens);
        exec.setTotalDurationMs(Duration.between(exec.getStartedAt(), exec.getFinishedAt()).toMillis());
        executionRepository.save(exec);

        auditLogRepository.save(new AuditLog(
                "engine", usedMockAi ? "EXECUTION_COMPLETED_MOCK" : "EXECUTION_COMPLETED", "WORKFLOW_EXECUTION", executionId,
                toJson(Map.of("durationMs", exec.getTotalDurationMs(), "totalTokens", totalTokens))
        ));
    }

    private Map<String, Object> buildStepInputRecord(WorkflowStepDef def,
                                                     Map<String, Object> resolvedConfig,
                                                     Map<String, Object> inputMap,
                                                     Map<String, Map<String, Object>> stepOutputs) {
        Map<String, Object> record = new LinkedHashMap<>();
        if (def.type() == Enums.StepType.TOOL_CALL) {
            record.put("toolName", def.toolName());
            record.put("arguments", resolvedConfig);
            return record;
        }
        if (def.type() == Enums.StepType.CONDITION) {
            record.put("condition", def.condition());
            record.put("evaluatedExpression", interpolateString(def.condition(), inputMap, stepOutputs));
            return record;
        }
        if (def.prompt() != null && !def.prompt().isBlank()) {
            record.put("prompt", interpolateString(def.prompt(), inputMap, stepOutputs));
        }
        record.put("workflowInput", inputMap);
        record.put("contextStepIds", new ArrayList<>(stepOutputs.keySet()));
        if (def.agentId() != null && !def.agentId().isBlank()) {
            record.put("agentId", def.agentId());
        }
        if (!resolvedConfig.isEmpty()) {
            record.put("config", resolvedConfig);
        }
        return record;
    }

    private record StepExecOutcome(Map<String, Object> output, int tokensUsed) {}

    private StepExecOutcome executeSingleStep(String executionId,
                                              WorkflowStepDef def,
                                              Map<String, Object> resolvedConfig,
                                              Map<String, Object> inputMap,
                                              Map<String, Map<String, Object>> stepOutputs,
                                              Map<String, Object> lastOutput) {
        return switch (def.type()) {
            case TOOL_CALL -> {
                String toolName = def.toolName();
                if (toolName == null || toolName.isBlank()) {
                    throw new IllegalArgumentException("TOOL_CALL step requires toolName");
                }
                ToolResult result = toolRegistry.execute(toolName, resolvedConfig);
                ToolCallRecord rec = new ToolCallRecord();
                rec.setExecutionId(executionId);
                rec.setStepId(def.id());
                rec.setToolName(toolName);
                rec.setArgumentsJson(toJson(resolvedConfig));
                rec.setResultJson(result.success() ? toJson(result.output()) : null);
                rec.setStatus(result.success() ? Enums.ToolCallStatus.SUCCESS : Enums.ToolCallStatus.ERROR);
                rec.setErrorMessage(result.error());
                rec.setDurationMs(result.durationMs());
                rec.setIteration(1);
                toolCallRepository.save(rec);
                if (!result.success()) {
                    throw new RuntimeException(result.error());
                }
                yield new StepExecOutcome(result.output(), 0);
            }
            case LLM_PROMPT -> {
                LlmProvider provider = llmProviderRouter.resolve();
                String promptText = interpolateString(
                        def.prompt() == null ? "Summarize the input data." : def.prompt(),
                        inputMap, stepOutputs);
                Map<String, Object> ctx = new LinkedHashMap<>(lastOutput);
                ctx.putAll(inputMap);
                LlmResponse resp = provider.complete(new LlmRequest(
                        "You are AgentForge, a concise technical analysis assistant.",
                        List.of(new LlmMessage("user", promptText)),
                        List.of(),
                        "auto",
                        1024,
                        ctx
                ));
                Map<String, Object> out = new LinkedHashMap<>();
                out.put("mockMode", "mock".equalsIgnoreCase(resp.providerName()));
                out.put("provider", resp.providerName());
                out.put("model", resp.model());
                out.put("response", resp.content());
                out.put("tokens", resp.totalTokens());
                yield new StepExecOutcome(out, resp.totalTokens());
            }
            case AGENT_TASK -> {
                AgentDefinition agent = (def.agentId() != null && !def.agentId().isBlank())
                        ? agentRepository.findById(def.agentId()).orElseGet(this::defaultFallbackAgent)
                        : agentRepository.findAllByOrderByUpdatedAtDesc().stream().findFirst().orElseGet(this::defaultFallbackAgent);

                String task = interpolateString(
                        def.prompt() == null ? "Analyze input and accomplish objective." : def.prompt(),
                        inputMap, stepOutputs);
                Map<String, Object> ctx = new LinkedHashMap<>(inputMap);
                ctx.putAll(lastOutput);

                AgentExecutor.AgentRunResult runResult = agentExecutor.run(
                        executionId, def.id(), agent, task, ctx,
                        () -> executionRepository.findById(executionId)
                                .map(WorkflowExecution::isCancelRequested).orElse(false)
                );
                if (!runResult.success()) {
                    throw new RuntimeException(runResult.stopReason() + ": " + runResult.finalAnswer());
                }
                Map<String, Object> out = new LinkedHashMap<>();
                out.put("mockMode", "mock".equalsIgnoreCase(runResult.providerName()));
                out.put("agentName", agent.getName());
                out.put("provider", runResult.providerName());
                out.put("answer", runResult.finalAnswer());
                out.put("iterations", runResult.iterations());
                out.put("stopReason", runResult.stopReason());
                out.put("tokens", runResult.totalTokens());
                out.put("trace", runResult.trace());
                yield new StepExecOutcome(out, runResult.totalTokens());
            }
            case REPORT_GENERATOR -> {
                LlmProvider provider = llmProviderRouter.resolve();
                Map<String, Object> ctx = new LinkedHashMap<>(inputMap);
                // Merge all prior step outputs for rich context
                for (Map<String, Object> o : stepOutputs.values()) {
                    ctx.putAll(o);
                }
                ctx.put("reportMode", true);
                String prompt = interpolateString(
                        def.prompt() == null ? "Generate a structured JSON project report." : def.prompt(),
                        inputMap, stepOutputs);

                LlmResponse resp = provider.complete(new LlmRequest(
                        "Return valid JSON only with keys: title, executiveSummary, repository, metrics, techStack, keyFindings, recommendations, generatedAt.",
                        List.of(new LlmMessage("user", prompt)),
                        List.of(),
                        "auto",
                        1500,
                        ctx
                ));

                Map<String, Object> reportMap = validateOrWrapReport(resp.content(), ctx, resp.providerName());
                Map<String, Object> out = new LinkedHashMap<>();
                out.put("mockMode", "mock".equalsIgnoreCase(resp.providerName()));
                out.put("validated", true);
                out.put("provider", resp.providerName());
                out.put("report", reportMap);
                yield new StepExecOutcome(out, resp.totalTokens());
            }
            case HUMAN_APPROVAL -> new StepExecOutcome(Map.of("approved", true), 0);
            case CONDITION -> {
                String expr = def.condition() != null && !def.condition().isBlank()
                        ? def.condition()
                        : String.valueOf(resolvedConfig.getOrDefault("expression", ""));
                boolean matched = evaluateCondition(expr, inputMap, stepOutputs);
                String target = matched ? def.nextStepOnTrue() : def.nextStepOnFalse();
                Map<String, Object> out = new LinkedHashMap<>();
                out.put("expression", expr);
                out.put("matched", matched);
                out.put("branch", matched ? "true" : "false");
                out.put("nextStep", (target == null || target.isBlank()) ? "next_sequential" : target);
                yield new StepExecOutcome(out, 0);
            }
        };
    }

    private boolean evaluateCondition(String rawExpr,
                                      Map<String, Object> inputMap,
                                      Map<String, Map<String, Object>> stepOutputs) {
        if (rawExpr == null || rawExpr.isBlank()) return false;
        String resolved = interpolateString(rawExpr.trim(), inputMap, stepOutputs).trim();
        for (String op : List.of(">=", "<=", "==", "!=", ">", "<")) {
            int idx = resolved.indexOf(op);
            if (idx > 0) {
                String left = stripQuotes(resolved.substring(0, idx).trim());
                String right = stripQuotes(resolved.substring(idx + op.length()).trim());
                return compareValues(left, right, op);
            }
        }
        return Boolean.parseBoolean(resolved);
    }

    private boolean compareValues(String left, String right, String op) {
        try {
            double l = Double.parseDouble(left);
            double r = Double.parseDouble(right);
            return switch (op) {
                case ">" -> l > r;
                case "<" -> l < r;
                case ">=" -> l >= r;
                case "<=" -> l <= r;
                case "==" -> Double.compare(l, r) == 0;
                case "!=" -> Double.compare(l, r) != 0;
                default -> false;
            };
        } catch (NumberFormatException ignored) {
            return switch (op) {
                case "==" -> left.equalsIgnoreCase(right);
                case "!=" -> !left.equalsIgnoreCase(right);
                case ">" -> left.compareToIgnoreCase(right) > 0;
                case "<" -> left.compareToIgnoreCase(right) < 0;
                case ">=" -> left.compareToIgnoreCase(right) >= 0;
                case "<=" -> left.compareToIgnoreCase(right) <= 0;
                default -> false;
            };
        }
    }

    private String stripQuotes(String s) {
        if (s.length() >= 2 && ((s.startsWith("\"") && s.endsWith("\"")) || (s.startsWith("'") && s.endsWith("'")))) {
            return s.substring(1, s.length() - 1);
        }
        return s;
    }

    private int findStepIndex(List<WorkflowStepDef> steps, String stepId) {
        for (int i = 0; i < steps.size(); i++) {
            if (stepId.equals(steps.get(i).id())) return i;
        }
        return -1;
    }

    private Map<String, Object> validateOrWrapReport(String rawContent, Map<String, Object> ctx, String providerName) {
        try {
            String json = rawContent.trim();
            int start = json.indexOf('{');
            int end = json.lastIndexOf('}');
            if (start >= 0 && end > start) {
                json = json.substring(start, end + 1);
            }
            Map<String, Object> parsed = objectMapper.readValue(json, new TypeReference<>() {});
            parsed.putIfAbsent("title", "Repository Research Report");
            parsed.putIfAbsent("executiveSummary", "Summary generated by " + providerName);
            parsed.putIfAbsent("generatedAt", Instant.now().toString());
            parsed.putIfAbsent("provider", providerName);
            return parsed;
        } catch (Exception e) {
            Map<String, Object> fallback = new LinkedHashMap<>();
            fallback.put("title", "Research Report: " + ctx.getOrDefault("fullName", ctx.getOrDefault("repoUrl", "Target")));
            fallback.put("executiveSummary", rawContent);
            fallback.put("generatedAt", Instant.now().toString());
            fallback.put("provider", providerName);
            fallback.put("validationNote", "Wrapped plain-text model response into structured schema.");
            return fallback;
        }
    }

    private AgentDefinition defaultFallbackAgent() {
        AgentDefinition a = new AgentDefinition();
        a.setName("Default Research Agent");
        a.setSystemPrompt("Use registered tools carefully and produce concise structured findings.");
        a.setMaxSteps(6);
        a.setMaxDurationSeconds(60);
        a.setMaxRetries(1);
        a.setTokenBudget(4000);
        a.setAllowedToolsJson("[\"github_repo\",\"calculator\",\"datetime\",\"text_json\",\"workflow_log\"]");
        return a;
    }

    private void failExecution(WorkflowExecution exec, String message) {
        exec.setStatus(Enums.ExecutionStatus.FAILED);
        exec.setErrorMessage(message);
        exec.setFinishedAt(Instant.now());
        exec.setTotalDurationMs(Duration.between(exec.getStartedAt(), exec.getFinishedAt()).toMillis());
        executionRepository.save(exec);
        auditLogRepository.save(new AuditLog("engine", "EXECUTION_FAILED", "WORKFLOW_EXECUTION", exec.getId(),
                toJson(Map.of("error", message == null ? "" : message))));
    }

    private void markRemainingCancelled(List<ExecutionStep> steps, int fromIndex) {
        for (int i = fromIndex; i < steps.size(); i++) {
            ExecutionStep s = steps.get(i);
            if (s.getStatus() == Enums.StepStatus.PENDING) {
                s.setStatus(Enums.StepStatus.SKIPPED);
                stepRepository.save(s);
            }
        }
    }

    private Map<String, Map<String, Object>> hydrateCompletedOutputs(List<ExecutionStep> steps) {
        Map<String, Map<String, Object>> map = new LinkedHashMap<>();
        for (ExecutionStep s : steps) {
            if (s.getStatus() == Enums.StepStatus.COMPLETED && s.getOutputJson() != null) {
                map.put(s.getStepId(), parseMap(s.getOutputJson()));
            }
        }
        return map;
    }

    private Map<String, Object> interpolateMap(Map<String, Object> source,
                                               Map<String, Object> input,
                                               Map<String, Map<String, Object>> stepOutputs) {
        Map<String, Object> result = new LinkedHashMap<>();
        for (var e : source.entrySet()) {
            Object v = e.getValue();
            if (v instanceof String s) {
                result.put(e.getKey(), interpolateString(s, input, stepOutputs));
            } else {
                result.put(e.getKey(), v);
            }
        }
        return result;
    }

    public String interpolateString(String template, Map<String, Object> input, Map<String, Map<String, Object>> stepOutputs) {
        if (template == null || !template.contains("{{")) return template;
        Matcher m = TEMPLATE_PATTERN.matcher(template);
        StringBuilder sb = new StringBuilder();
        while (m.find()) {
            String expr = m.group(1);
            Object resolved = resolveExpression(expr, input, stepOutputs);
            String replacement = resolved == null ? "" : (resolved instanceof String s ? s : toJson(resolved));
            m.appendReplacement(sb, Matcher.quoteReplacement(replacement));
        }
        m.appendTail(sb);
        return sb.toString();
    }

    private Object resolveExpression(String expr, Map<String, Object> input, Map<String, Map<String, Object>> stepOutputs) {
        String[] parts = expr.split("\\.");
        if (parts.length >= 2 && "input".equals(parts[0])) {
            Object curr = input.get(parts[1]);
            for (int i = 2; i < parts.length && curr instanceof Map<?, ?> map; i++) {
                curr = map.get(parts[i]);
            }
            return curr;
        }
        if (parts.length >= 3 && "steps".equals(parts[0]) && "output".equals(parts[2])) {
            Map<String, Object> out = stepOutputs.get(parts[1]);
            if (out == null) return null;
            if (parts.length == 3) return out;
            Object curr = out;
            for (int i = 3; i < parts.length && curr instanceof Map<?, ?> map; i++) {
                curr = map.get(parts[i]);
            }
            return curr;
        }
        return null;
    }

    public List<WorkflowStepDef> parseSteps(String json) {
        try {
            return objectMapper.readValue(json, new TypeReference<>() {});
        } catch (Exception e) {
            throw new IllegalArgumentException("Invalid workflow steps JSON: " + e.getMessage());
        }
    }

    private Map<String, Object> parseMap(String json) {
        if (json == null || json.isBlank()) return new LinkedHashMap<>();
        try {
            return objectMapper.readValue(json, new TypeReference<>() {});
        } catch (Exception e) {
            return new LinkedHashMap<>();
        }
    }

    private String toJson(Object obj) {
        try {
            return objectMapper.writeValueAsString(obj);
        } catch (Exception e) {
            return "{}";
        }
    }
}
