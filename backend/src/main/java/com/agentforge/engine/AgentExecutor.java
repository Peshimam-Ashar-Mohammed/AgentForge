package com.agentforge.engine;

import com.agentforge.domain.AgentDefinition;
import com.agentforge.domain.Enums;
import com.agentforge.domain.ToolCallRecord;
import com.agentforge.llm.LlmModels.*;
import com.agentforge.llm.LlmProviderRouter;
import com.agentforge.repository.ToolCallRecordRepository;
import com.agentforge.tool.ToolModels.ToolDefinition;
import com.agentforge.tool.ToolModels.ToolResult;
import com.agentforge.tool.ToolRegistry;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.function.BooleanSupplier;

@Component
public class AgentExecutor {

    public record AgentRunResult(
            boolean success,
            String finalAnswer,
            String stopReason,
            int iterations,
            int totalTokens,
            long durationMs,
            String providerName,
            List<Map<String, Object>> trace
    ) {}

    private final ToolRegistry toolRegistry;
    private final LlmProviderRouter llmProviderRouter;
    private final ToolCallRecordRepository toolCallRecordRepository;
    private final ObjectMapper objectMapper;

    public AgentExecutor(ToolRegistry toolRegistry,
                         LlmProviderRouter llmProviderRouter,
                         ToolCallRecordRepository toolCallRecordRepository,
                         ObjectMapper objectMapper) {
        this.toolRegistry = toolRegistry;
        this.llmProviderRouter = llmProviderRouter;
        this.toolCallRecordRepository = toolCallRecordRepository;
        this.objectMapper = objectMapper;
    }

    public AgentRunResult run(String executionId,
                              String stepId,
                              AgentDefinition agent,
                              String task,
                              Map<String, Object> initialContext,
                              BooleanSupplier cancelCheck) {
        Instant startedAt = Instant.now();
        LlmProvider provider = llmProviderRouter.resolve();
        int maxSteps = Math.max(1, Math.min(20, agent.getMaxSteps()));
        long maxDurationMs = Math.max(1, agent.getMaxDurationSeconds()) * 1000L;
        int tokenBudget = Math.max(100, agent.getTokenBudget());
        int maxRetries = Math.max(0, Math.min(5, agent.getMaxRetries()));

        List<ToolDefinition> allowedTools = resolveAllowedTools(agent);
        Set<String> allowedToolNames = new HashSet<>();
        allowedTools.forEach(t -> allowedToolNames.add(t.name()));

        List<LlmMessage> messages = new ArrayList<>();
        messages.add(new LlmMessage("user", task));

        List<Map<String, Object>> trace = new ArrayList<>();
        Set<String> seenToolSignatures = new HashSet<>();
        int totalTokens = 0;
        String finalAnswer = "";
        String stopReason = "COMPLETED";

        for (int iteration = 1; iteration <= maxSteps; iteration++) {
            if (cancelCheck.getAsBoolean()) {
                return finish(false, "Execution cancelled by user.", "CANCELLED",
                        iteration - 1, totalTokens, startedAt, provider.name(), trace);
            }
            if (Duration.between(startedAt, Instant.now()).toMillis() > maxDurationMs) {
                return finish(false, "Agent exceeded maximum duration limit (" + agent.getMaxDurationSeconds() + "s).",
                        "TIMEOUT", iteration - 1, totalTokens, startedAt, provider.name(), trace);
            }
            if (totalTokens >= tokenBudget) {
                return finish(false, "Agent reached token budget limit (" + tokenBudget + " tokens).",
                        "TOKEN_BUDGET_EXCEEDED", iteration - 1, totalTokens, startedAt, provider.name(), trace);
            }

            Map<String, Object> ctx = new LinkedHashMap<>(initialContext == null ? Map.of() : initialContext);
            ctx.put("agentMode", true);
            ctx.put("iteration", iteration);

            LlmRequest llmRequest = new LlmRequest(
                    agent.getSystemPrompt(),
                    List.copyOf(messages),
                    allowedTools,
                    agent.getModelName(),
                    Math.min(1024, Math.max(128, tokenBudget - totalTokens)),
                    ctx
            );

            LlmResponse response = provider.complete(llmRequest);
            totalTokens += response.totalTokens();

            if (totalTokens > tokenBudget) {
                Map<String, Object> entry = new LinkedHashMap<>();
                entry.put("iteration", iteration);
                entry.put("thought", response.content());
                entry.put("tokens", response.totalTokens());
                trace.add(entry);
                return finish(false, "Agent exceeded token budget (" + totalTokens + "/" + tokenBudget + ").",
                        "TOKEN_BUDGET_EXCEEDED", iteration, totalTokens, startedAt, provider.name(), trace);
            }

            if (response.toolCall() == null || response.finalAnswer()) {
                finalAnswer = response.content();
                Map<String, Object> entry = new LinkedHashMap<>();
                entry.put("iteration", iteration);
                entry.put("decision", "final_answer");
                entry.put("summary", truncate(finalAnswer, 400));
                entry.put("tokens", response.totalTokens());
                trace.add(entry);
                return finish(true, finalAnswer, "COMPLETED",
                        iteration, totalTokens, startedAt, provider.name(), trace);
            }

            LlmToolCall call = response.toolCall();
            String signature = call.toolName() + "::" + toJsonSafe(call.arguments());
            if (!seenToolSignatures.add(signature)) {
                return finish(false, "Loop detected: agent attempted identical tool call '" + call.toolName() + "' twice.",
                        "LOOP_DETECTED", iteration, totalTokens, startedAt, provider.name(), trace);
            }

            if (!allowedToolNames.contains(call.toolName())) {
                String denied = "Tool '" + call.toolName() + "' is not authorized for agent '" + agent.getName() + "'.";
                saveToolRecord(executionId, stepId, call.toolName(), call.arguments(), null, Enums.ToolCallStatus.ERROR, denied, 0, iteration);
                messages.add(new LlmMessage("tool", "ERROR: " + denied));
                trace.add(Map.of("iteration", iteration, "tool", call.toolName(), "status", "DENIED", "error", denied));
                continue;
            }

            ToolResult result = null;
            for (int attempt = 0; attempt <= maxRetries; attempt++) {
                result = toolRegistry.execute(call.toolName(), call.arguments());
                if (result.success()) break;
            }

            assert result != null;
            saveToolRecord(executionId, stepId, call.toolName(), call.arguments(), result.output(),
                    result.success() ? Enums.ToolCallStatus.SUCCESS : Enums.ToolCallStatus.ERROR,
                    result.error(), result.durationMs(), iteration);

            String toolPayload = result.success() ? toJsonSafe(result.output()) : "ERROR: " + result.error();
            messages.add(new LlmMessage("assistant", response.content()));
            messages.add(new LlmMessage("tool", "Tool '" + call.toolName() + "' result: " + truncate(toolPayload, 2000)));

            Map<String, Object> entry = new LinkedHashMap<>();
            entry.put("iteration", iteration);
            entry.put("decision", "tool_call");
            entry.put("tool", call.toolName());
            entry.put("status", result.success() ? "SUCCESS" : "ERROR");
            entry.put("durationMs", result.durationMs());
            entry.put("tokens", response.totalTokens());
            if (!result.success()) entry.put("error", result.error());
            trace.add(entry);
        }

        stopReason = "MAX_STEPS_REACHED";
        return finish(false, "Agent stopped after reaching maxSteps limit (" + maxSteps + ").",
                stopReason, maxSteps, totalTokens, startedAt, provider.name(), trace);
    }

    private List<ToolDefinition> resolveAllowedTools(AgentDefinition agent) {
        try {
            List<String> names = objectMapper.readValue(agent.getAllowedToolsJson(), new TypeReference<>() {});
            if (names == null || names.isEmpty()) {
                return List.of();
            }
            Set<String> nameSet = new HashSet<>(names);
            return toolRegistry.listDefinitions().stream()
                    .filter(d -> nameSet.contains(d.name()))
                    .toList();
        } catch (Exception e) {
            return List.of();
        }
    }

    private void saveToolRecord(String executionId, String stepId, String toolName,
                                Map<String, Object> args, Map<String, Object> output,
                                Enums.ToolCallStatus status, String error, long durationMs, int iteration) {
        if (executionId == null || executionId.startsWith("unit-")) return;
        ToolCallRecord record = new ToolCallRecord();
        record.setExecutionId(executionId);
        record.setStepId(stepId);
        record.setToolName(toolName);
        record.setArgumentsJson(toJsonSafe(args));
        record.setResultJson(output == null ? null : toJsonSafe(output));
        record.setStatus(status);
        record.setErrorMessage(error);
        record.setDurationMs(durationMs);
        record.setIteration(iteration);
        toolCallRecordRepository.save(record);
    }

    private AgentRunResult finish(boolean success, String answer, String reason,
                                  int iterations, int tokens, Instant startedAt,
                                  String providerName, List<Map<String, Object>> trace) {
        long duration = Math.max(0, Duration.between(startedAt, Instant.now()).toMillis());
        return new AgentRunResult(success, answer, reason, iterations, tokens, duration, providerName, trace);
    }

    private String toJsonSafe(Object obj) {
        try {
            return objectMapper.writeValueAsString(obj);
        } catch (Exception e) {
            return String.valueOf(obj);
        }
    }

    private String truncate(String s, int max) {
        if (s == null) return "";
        return s.length() > max ? s.substring(0, max) + "..." : s;
    }
}
