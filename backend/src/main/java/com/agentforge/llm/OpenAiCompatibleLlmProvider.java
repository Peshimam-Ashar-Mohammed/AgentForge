package com.agentforge.llm;

import com.agentforge.config.AppProperties;
import com.agentforge.llm.LlmModels.*;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.*;

@Component("openAiCompatibleLlmProvider")
public class OpenAiCompatibleLlmProvider implements LlmProvider {

    private static final Logger log = LoggerFactory.getLogger(OpenAiCompatibleLlmProvider.class);
    private final AppProperties properties;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;

    public OpenAiCompatibleLlmProvider(AppProperties properties, ObjectMapper objectMapper) {
        this.properties = properties;
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(10))
                .build();
    }

    @Override
    public String name() {
        return "openai-compatible";
    }

    @Override
    public boolean isAvailable() {
        return properties.getLlm().hasApiKey();
    }

    @Override
    public String activeModel() {
        return properties.getLlm().getModel();
    }

    @Override
    public LlmResponse complete(LlmRequest request) {
        if (!isAvailable()) {
            throw new IllegalStateException("OpenAI-compatible LLM provider requires AGENTFORGE_LLM_API_KEY");
        }
        String baseUrl = properties.getLlm().getBaseUrl().replaceAll("/+$", "");
        String model = (request.preferredModel() != null && !request.preferredModel().isBlank() && !"auto".equalsIgnoreCase(request.preferredModel()))
                ? request.preferredModel()
                : properties.getLlm().getModel();

        try {
            List<Map<String, String>> messages = new ArrayList<>();
            if (request.systemPrompt() != null && !request.systemPrompt().isBlank()) {
                messages.add(Map.of("role", "system", "content", request.systemPrompt()));
            }
            for (LlmMessage msg : request.messages()) {
                String mappedRole = "tool".equals(msg.role()) ? "user" : msg.role();
                messages.add(Map.of("role", mappedRole, "content", msg.content()));
            }

            Map<String, Object> body = new LinkedHashMap<>();
            body.put("model", model);
            body.put("messages", messages);
            body.put("max_tokens", Math.max(128, Math.min(4096, request.maxTokens())));
            body.put("temperature", 0.2);

            if (request.availableTools() != null && !request.availableTools().isEmpty()) {
                List<Map<String, Object>> toolsSpec = new ArrayList<>();
                for (var t : request.availableTools()) {
                    Map<String, Object> props = new LinkedHashMap<>();
                    List<String> req = new ArrayList<>();
                    for (var f : t.inputSchema()) {
                        String jType = switch (f.type()) {
                            case "number" -> "number";
                            case "boolean" -> "boolean";
                            default -> "string";
                        };
                        props.put(f.name(), Map.of("type", jType, "description", f.description() == null ? "" : f.description()));
                        if (f.required()) req.add(f.name());
                    }
                    toolsSpec.add(Map.of(
                            "type", "function",
                            "function", Map.of(
                                    "name", t.name(),
                                    "description", t.description() == null ? "" : t.description(),
                                    "parameters", Map.of("type", "object", "properties", props, "required", req)
                            )
                    ));
                }
                body.put("tools", toolsSpec);
                body.put("tool_choice", "auto");
            }

            String payload = objectMapper.writeValueAsString(body);
            HttpRequest httpRequest = HttpRequest.newBuilder(URI.create(baseUrl + "/chat/completions"))
                    .timeout(Duration.ofSeconds(properties.getLlm().getTimeoutSeconds()))
                    .header("Content-Type", "application/json")
                    .header("Authorization", "Bearer " + properties.getLlm().getApiKey().trim())
                    .POST(HttpRequest.BodyPublishers.ofString(payload))
                    .build();

            HttpResponse<String> response = httpClient.send(httpRequest, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                log.error("LLM endpoint returned HTTP {}", response.statusCode());
                if (response.statusCode() == 401 || response.statusCode() == 403) {
                    throw new RuntimeException("LLM authentication failed (HTTP " + response.statusCode() + "). Verify AGENTFORGE_LLM_API_KEY.");
                }
                if (response.statusCode() == 429) {
                    throw new RuntimeException("LLM rate limit exceeded (HTTP 429).");
                }
                throw new RuntimeException("LLM provider returned HTTP " + response.statusCode());
            }

            JsonNode root = objectMapper.readTree(response.body());
            JsonNode messageNode = root.path("choices").path(0).path("message");
            String content = messageNode.path("content").asText("");
            int promptTokens = root.path("usage").path("prompt_tokens").asInt(0);
            int completionTokens = root.path("usage").path("completion_tokens").asInt(0);
            int totalTokens = root.path("usage").path("total_tokens").asInt(promptTokens + completionTokens);

            LlmToolCall toolCall = parseNativeToolCall(messageNode);
            if (toolCall == null) {
                toolCall = tryParseToolDirective(content);
            }
            return new LlmResponse(
                    name(),
                    root.path("model").asText(model),
                    content,
                    toolCall,
                    promptTokens,
                    completionTokens,
                    totalTokens,
                    toolCall == null
            );
        } catch (RuntimeException e) {
            throw e;
        } catch (Exception e) {
            throw new RuntimeException("Failed to call OpenAI-compatible LLM provider: " + e.getMessage(), e);
        }
    }

    @SuppressWarnings("unchecked")
    private LlmToolCall parseNativeToolCall(JsonNode messageNode) {
        JsonNode calls = messageNode.path("tool_calls");
        if (!calls.isArray() || calls.isEmpty()) return null;
        JsonNode first = calls.get(0);
        String name = first.path("function").path("name").asText("");
        if (name.isBlank()) return null;
        String argsRaw = first.path("function").path("arguments").asText("{}");
        try {
            Map<String, Object> args = objectMapper.readValue(argsRaw, Map.class);
            return new LlmToolCall(name, args == null ? Map.of() : args);
        } catch (Exception e) {
            return new LlmToolCall(name, Map.of());
        }
    }

    private LlmToolCall tryParseToolDirective(String content) {
        if (content == null || !content.contains("\"tool_call\"")) {
            return null;
        }
        try {
            int start = content.indexOf('{');
            int end = content.lastIndexOf('}');
            if (start < 0 || end <= start) return null;
            JsonNode node = objectMapper.readTree(content.substring(start, end + 1));
            JsonNode tc = node.path("tool_call");
            String name = tc.path("name").asText("");
            if (name.isBlank()) return null;
            @SuppressWarnings("unchecked")
            Map<String, Object> args = tc.has("arguments") && tc.get("arguments").isObject()
                    ? objectMapper.convertValue(tc.get("arguments"), Map.class)
                    : Map.of();
            return new LlmToolCall(name, args);
        } catch (Exception e) {
            return null;
        }
    }
}
