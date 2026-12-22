package com.agentforge.tool;

import java.util.List;
import java.util.Map;

public final class ToolModels {
    private ToolModels() {}

    public record ToolInputField(
            String name,
            String type,
            String description,
            boolean required,
            Object defaultValue
    ) {}

    public record ToolDefinition(
            String name,
            String description,
            String category,
            boolean sensitive,
            List<ToolInputField> inputSchema,
            String safetyNote
    ) {}

    public record ToolResult(
            String toolName,
            boolean success,
            Map<String, Object> output,
            String error,
            long durationMs
    ) {
        public static ToolResult ok(String toolName, Map<String, Object> output, long durationMs) {
            return new ToolResult(toolName, true, output, null, durationMs);
        }

        public static ToolResult fail(String toolName, String error, long durationMs) {
            return new ToolResult(toolName, false, Map.of(), error, durationMs);
        }
    }

    public interface Tool {
        ToolDefinition definition();
        Map<String, Object> execute(Map<String, Object> arguments) throws Exception;
    }
}
