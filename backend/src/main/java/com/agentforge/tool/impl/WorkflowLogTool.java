package com.agentforge.tool.impl;

import com.agentforge.tool.ToolModels.Tool;
import com.agentforge.tool.ToolModels.ToolDefinition;
import com.agentforge.tool.ToolModels.ToolInputField;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@Component
public class WorkflowLogTool implements Tool {

    private static final Logger log = LoggerFactory.getLogger(WorkflowLogTool.class);

    @Override
    public ToolDefinition definition() {
        return new ToolDefinition(
                "workflow_log",
                "Emits a structured log message recorded into execution history and server logs.",
                "observability",
                false,
                List.of(
                        new ToolInputField("message", "string", "Structured log message", true, null),
                        new ToolInputField("level", "string", "Log level: INFO | WARN | ERROR", false, "INFO"),
                        new ToolInputField("tag", "string", "Optional short category tag", false, "workflow")
                ),
                "Read-safe structured logging only. Never writes arbitrary files."
        );
    }

    @Override
    public Map<String, Object> execute(Map<String, Object> arguments) {
        String level = arguments.getOrDefault("level", "INFO").toString().trim().toUpperCase();
        if (!List.of("INFO", "WARN", "ERROR").contains(level)) {
            throw new IllegalArgumentException("Level must be INFO, WARN, or ERROR");
        }
        String tag = arguments.getOrDefault("tag", "workflow").toString().trim();
        String message = arguments.get("message").toString();
        String sanitized = message.length() > 1000 ? message.substring(0, 1000) : message;

        switch (level) {
            case "WARN" -> log.warn("[AgentForge:{}] {}", tag, sanitized);
            case "ERROR" -> log.error("[AgentForge:{}] {}", tag, sanitized);
            default -> log.info("[AgentForge:{}] {}", tag, sanitized);
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("logged", true);
        out.put("level", level);
        out.put("tag", tag);
        out.put("message", sanitized);
        out.put("timestamp", Instant.now().toString());
        return out;
    }
}
