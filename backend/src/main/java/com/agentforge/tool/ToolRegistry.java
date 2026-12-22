package com.agentforge.tool;

import com.agentforge.tool.ToolModels.Tool;
import com.agentforge.tool.ToolModels.ToolDefinition;
import com.agentforge.tool.ToolModels.ToolInputField;
import com.agentforge.tool.ToolModels.ToolResult;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.util.*;

@Component
public class ToolRegistry {

    private static final Logger log = LoggerFactory.getLogger(ToolRegistry.class);
    private final Map<String, Tool> tools = new LinkedHashMap<>();

    public ToolRegistry(List<Tool> toolBeans) {
        for (Tool tool : toolBeans) {
            ToolDefinition def = tool.definition();
            tools.put(def.name(), tool);
        }
        log.info("Registered {} AgentForge tools: {}", tools.size(), tools.keySet());
    }

    public List<ToolDefinition> listDefinitions() {
        return tools.values().stream().map(Tool::definition).toList();
    }

    public Optional<ToolDefinition> getDefinition(String name) {
        Tool tool = tools.get(name);
        return tool == null ? Optional.empty() : Optional.of(tool.definition());
    }

    public boolean exists(String name) {
        return tools.containsKey(name);
    }

    public ToolResult execute(String name, Map<String, Object> rawArgs) {
        long startNs = System.nanoTime();
        Tool tool = tools.get(name);
        if (tool == null) {
            return ToolResult.fail(name, "Unknown tool: " + name, elapsedMs(startNs));
        }

        Map<String, Object> args = rawArgs == null ? new LinkedHashMap<>() : new LinkedHashMap<>(rawArgs);
        try {
            validateAndApplyDefaults(tool.definition(), args);
            Map<String, Object> output = tool.execute(args);
            long duration = elapsedMs(startNs);
            log.info("Tool '{}' executed successfully in {} ms", name, duration);
            return ToolResult.ok(name, output == null ? Map.of() : output, duration);
        } catch (IllegalArgumentException e) {
            long duration = elapsedMs(startNs);
            log.warn("Tool '{}' validation failed in {} ms: {}", name, duration, e.getMessage());
            return ToolResult.fail(name, "Validation error: " + e.getMessage(), duration);
        } catch (Exception e) {
            long duration = elapsedMs(startNs);
            log.error("Tool '{}' failed in {} ms: {}", name, duration, e.getMessage());
            return ToolResult.fail(name, e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage(), duration);
        }
    }

    public void validateAndApplyDefaults(ToolDefinition def, Map<String, Object> args) {
        for (ToolInputField field : def.inputSchema()) {
            Object val = args.get(field.name());
            if ((val == null || (val instanceof String s && s.isBlank())) && field.defaultValue() != null) {
                args.put(field.name(), field.defaultValue());
                val = field.defaultValue();
            }
            if (field.required() && (val == null || (val instanceof String s && s.isBlank()))) {
                throw new IllegalArgumentException("Missing required argument '" + field.name() + "'");
            }
            if (val == null) {
                continue;
            }
            switch (field.type()) {
                case "number" -> {
                    if (!(val instanceof Number)) {
                        try {
                            Double.parseDouble(val.toString());
                        } catch (NumberFormatException e) {
                            throw new IllegalArgumentException("Argument '" + field.name() + "' must be a number");
                        }
                    }
                }
                case "boolean" -> {
                    if (!(val instanceof Boolean) && !val.toString().equalsIgnoreCase("true") && !val.toString().equalsIgnoreCase("false")) {
                        throw new IllegalArgumentException("Argument '" + field.name() + "' must be a boolean");
                    }
                }
                case "string" -> {
                    if (val instanceof Map || val instanceof List) {
                        throw new IllegalArgumentException("Argument '" + field.name() + "' must be a string");
                    }
                }
                default -> { /* object / any */ }
            }
        }
    }

    private long elapsedMs(long startNs) {
        return Math.max(0, (System.nanoTime() - startNs) / 1_000_000L);
    }
}
