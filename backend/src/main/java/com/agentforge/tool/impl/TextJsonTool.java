package com.agentforge.tool.impl;

import com.agentforge.tool.ToolModels.Tool;
import com.agentforge.tool.ToolModels.ToolDefinition;
import com.agentforge.tool.ToolModels.ToolInputField;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Component;

import java.util.*;

@Component
public class TextJsonTool implements Tool {

    private final ObjectMapper objectMapper;

    public TextJsonTool(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    @Override
    public ToolDefinition definition() {
        return new ToolDefinition(
                "text_json",
                "Processes text and JSON safely: validate/pretty-print JSON, extract dot-path fields, compute text metrics, or truncate text.",
                "data",
                false,
                List.of(
                        new ToolInputField("operation", "string", "Operation: stats | validate_json | extract | truncate | keys", true, "stats"),
                        new ToolInputField("input", "string", "Text or JSON payload", true, null),
                        new ToolInputField("path", "string", "Dot-delimited JSON path for extract (e.g. 'languages.Java')", false, null),
                        new ToolInputField("maxLength", "number", "Max characters for truncate", false, 500)
                ),
                "In-memory text/JSON transformation. No scripts or regex backtracking."
        );
    }

    @Override
    public Map<String, Object> execute(Map<String, Object> arguments) throws Exception {
        String op = arguments.get("operation").toString().trim().toLowerCase();
        String input = arguments.get("input").toString();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("operation", op);

        switch (op) {
            case "stats" -> {
                String trimmed = input.trim();
                int words = trimmed.isEmpty() ? 0 : trimmed.split("\\s+").length;
                int lines = input.isEmpty() ? 0 : input.split("\\R", -1).length;
                out.put("characters", input.length());
                out.put("words", words);
                out.put("lines", lines);
            }
            case "validate_json" -> {
                JsonNode node = objectMapper.readTree(input);
                out.put("valid", true);
                out.put("type", node.getNodeType().name());
                out.put("formatted", objectMapper.writerWithDefaultPrettyPrinter().writeValueAsString(node));
            }
            case "keys" -> {
                JsonNode node = objectMapper.readTree(input);
                if (!node.isObject()) {
                    throw new IllegalArgumentException("JSON root must be an object for 'keys' operation");
                }
                List<String> keys = new ArrayList<>();
                node.fieldNames().forEachRemaining(keys::add);
                out.put("keys", keys);
                out.put("count", keys.size());
            }
            case "extract" -> {
                String path = arguments.getOrDefault("path", "").toString().trim();
                if (path.isEmpty()) {
                    throw new IllegalArgumentException("Argument 'path' is required for extract operation");
                }
                JsonNode current = objectMapper.readTree(input);
                for (String segment : path.split("\\.")) {
                    if (current == null || current.isMissingNode() || current.isNull()) {
                        break;
                    }
                    if (current.isArray() && segment.matches("\\d+")) {
                        current = current.get(Integer.parseInt(segment));
                    } else {
                        current = current.get(segment);
                    }
                }
                out.put("path", path);
                out.put("found", current != null && !current.isMissingNode());
                out.put("value", current == null ? null : objectMapper.treeToValue(current, Object.class));
            }
            case "truncate" -> {
                int max = Math.max(10, Math.min(20_000, (int) Double.parseDouble(arguments.getOrDefault("maxLength", 500).toString())));
                boolean truncated = input.length() > max;
                out.put("truncated", truncated);
                out.put("originalLength", input.length());
                out.put("result", truncated ? input.substring(0, max) + "..." : input);
            }
            default -> throw new IllegalArgumentException("Unsupported operation: " + op);
        }
        return out;
    }
}
