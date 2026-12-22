package com.agentforge.llm;

import com.agentforge.tool.ToolModels.ToolDefinition;

import java.util.List;
import java.util.Map;

public final class LlmModels {
    private LlmModels() {}

    public record LlmMessage(String role, String content) {}

    public record LlmToolCall(String toolName, Map<String, Object> arguments) {}

    public record LlmRequest(
            String systemPrompt,
            List<LlmMessage> messages,
            List<ToolDefinition> availableTools,
            String preferredModel,
            int maxTokens,
            Map<String, Object> context
    ) {}

    public record LlmResponse(
            String providerName,
            String model,
            String content,
            LlmToolCall toolCall,
            int promptTokens,
            int completionTokens,
            int totalTokens,
            boolean finalAnswer
    ) {}

    public interface LlmProvider {
        String name();
        boolean isAvailable();
        String activeModel();
        LlmResponse complete(LlmRequest request);
    }
}
