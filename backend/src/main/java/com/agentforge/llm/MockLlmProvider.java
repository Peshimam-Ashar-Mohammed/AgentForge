package com.agentforge.llm;

import com.agentforge.llm.LlmModels.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.*;

@Component("mockLlmProvider")
public class MockLlmProvider implements LlmProvider {

    private final ObjectMapper objectMapper;

    public MockLlmProvider(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    @Override
    public String name() {
        return "mock";
    }

    @Override
    public boolean isAvailable() {
        return true;
    }

    @Override
    public String activeModel() {
        return "agentforge-mock-v1";
    }

    @Override
    public LlmResponse complete(LlmRequest request) {
        String lastUserMsg = request.messages().stream()
                .filter(m -> "user".equals(m.role()))
                .reduce((a, b) -> b)
                .map(LlmMessage::content)
                .orElse("");

        Map<String, Object> ctx = request.context() == null ? Map.of() : request.context();
        boolean forceAgentStep = Boolean.TRUE.equals(ctx.get("agentMode"));

        if (forceAgentStep) {
            return handleAgentTurn(request, lastUserMsg, ctx);
        }

        if (Boolean.TRUE.equals(ctx.get("reportMode"))) {
            return handleReportGeneration(request, lastUserMsg, ctx);
        }

        // Standard prompt summarization
        String summary = synthesizeSummary(lastUserMsg, ctx);
        int promptTokens = estimateTokens(request.systemPrompt() + lastUserMsg);
        int completionTokens = estimateTokens(summary);
        return new LlmResponse(name(), activeModel(), summary, null,
                promptTokens, completionTokens, promptTokens + completionTokens, true);
    }

    private LlmResponse handleAgentTurn(LlmRequest request, String taskPrompt, Map<String, Object> ctx) {
        int iteration = ((Number) ctx.getOrDefault("iteration", 1)).intValue();
        Set<String> availableNames = new HashSet<>();
        for (var t : request.availableTools()) {
            availableNames.add(t.name());
        }

        // Check if prompt explicitly asks for a calculation
        if (iteration == 1 && availableNames.contains("calculator")
                && taskPrompt.toLowerCase(Locale.ROOT).matches(".*(calculate|compute|math|\\d+\\s*[+\\-*/^]\\s*\\d+).*")) {
            String expr = extractMathExpression(taskPrompt);
            if (expr != null) {
                LlmToolCall call = new LlmToolCall("calculator", Map.of("expression", expr, "precision", 4));
                return new LlmResponse(name(), activeModel(),
                        "Selected calculator tool to evaluate expression safely: " + expr,
                        call, 95, 38, 133, false);
            }
        }

        // Check if prompt references a GitHub repo on iteration 1
        if (iteration == 1 && availableNames.contains("github_repo")
                && taskPrompt.toLowerCase(Locale.ROOT).contains("github")) {
            String repoUrl = ctx.getOrDefault("repoUrl", "spring-projects/spring-boot").toString();
            LlmToolCall call = new LlmToolCall("github_repo", Map.of(
                    "repoUrl", repoUrl,
                    "includeReadme", true,
                    "includeLanguages", true
            ));
            return new LlmResponse(name(), activeModel(),
                    "Fetching repository metadata and language statistics via github_repo tool.",
                    call, 120, 42, 162, false);
        }

        // Iteration 2: log milestone if workflow_log is available and not yet used
        boolean alreadyLogged = request.messages().stream()
                .anyMatch(m -> "tool".equals(m.role()) && m.content().contains("\"logged\":true"));
        if (iteration == 2 && !alreadyLogged && availableNames.contains("workflow_log")) {
            LlmToolCall call = new LlmToolCall("workflow_log", Map.of(
                    "level", "INFO",
                    "tag", "agent",
                    "message", "Agent collected tool evidence and is finalizing analysis."
            ));
            return new LlmResponse(name(), activeModel(),
                    "Recording structured milestone via workflow_log before completing the task.",
                    call, 145, 36, 181, false);
        }

        // Final answer summarizing observations
        StringBuilder obs = new StringBuilder();
        for (LlmMessage m : request.messages()) {
            if ("tool".equals(m.role())) {
                obs.append("\n- ").append(m.content().length() > 260 ? m.content().substring(0, 260) + "..." : m.content());
            }
        }
        String finalText = obs.isEmpty()
                ? "Completed task directly using configured mock reasoning provider: " + truncate(taskPrompt, 240)
                : "Agent task completed successfully after inspecting tool results:" + obs;

        int pt = estimateTokens(taskPrompt + obs);
        int ct = estimateTokens(finalText);
        return new LlmResponse(name(), activeModel(), finalText, null, pt, ct, pt + ct, true);
    }

    private LlmResponse handleReportGeneration(LlmRequest request, String lastUserMsg, Map<String, Object> ctx) {
        String repoName = stringVal(ctx, "fullName", stringVal(ctx, "repoUrl", "unknown/repository"));
        String description = stringVal(ctx, "description", "Software repository analyzed by AgentForge.");
        String language = stringVal(ctx, "primaryLanguage", "Java");
        String license = stringVal(ctx, "license", "Unspecified");
        String source = stringVal(ctx, "source", "github_api");
        int stars = intVal(ctx, "stars", 0);
        int forks = intVal(ctx, "forks", 0);
        int openIssues = intVal(ctx, "openIssues", 0);
        String defaultBranch = stringVal(ctx, "defaultBranch", "main");

        Map<String, Object> report = new LinkedHashMap<>();
        report.put("title", "Repository Research Report: " + repoName);
        report.put("generatedAt", Instant.now().toString());
        report.put("provider", name());
        report.put("dataSource", source);
        report.put("repository", Map.of(
                "fullName", repoName,
                "url", stringVal(ctx, "htmlUrl", "https://github.com/" + repoName),
                "description", description,
                "defaultBranch", defaultBranch,
                "license", license,
                "primaryLanguage", language
        ));
        report.put("metrics", Map.of(
                "stars", stars,
                "forks", forks,
                "openIssues", openIssues,
                "healthAssessment", assessHealth(stars, openIssues)
        ));
        report.put("executiveSummary", String.format(
                "%s is an active %s repository (%s license) with %,d stars, %,d forks, and %,d open issues. "
                        + "This structured report was synthesized by AgentForge's deterministic mock LLM provider "
                        + "using validated repository metadata retrieved via %s.",
                repoName, language, license, stars, forks, openIssues, source));

        List<String> techStack = new ArrayList<>();
        Object langs = ctx.get("languages");
        if (langs instanceof Map<?, ?> lmap && !lmap.isEmpty()) {
            lmap.keySet().forEach(k -> techStack.add(k.toString()));
        } else {
            techStack.add(language);
        }
        report.put("techStack", techStack);

        report.put("keyFindings", List.of(
                "Primary language detected: " + language + " across branch '" + defaultBranch + "'.",
                "Community adoption: " + stars + " stars and " + forks + " forks.",
                "Backlog load: " + openIssues + " open issues (" + assessHealth(stars, openIssues) + ").",
                "Licensing posture: " + license + " — confirm compliance before commercial redistribution."
        ));
        report.put("recommendations", List.of(
                "Pin specific release tags or commit SHAs when integrating as a production dependency.",
                "Review recent security advisories and open issues tagged 'bug' or 'security'.",
                "Configure AGENTFORGE_LLM_API_KEY to upgrade report synthesis to an OpenAI-compatible model.",
                "Attach a scheduled trigger to monitor star, fork, and issue velocity over time."
        ));

        String json;
        try {
            json = objectMapper.writeValueAsString(report);
        } catch (Exception e) {
            json = "{\"title\":\"Report\",\"executiveSummary\":\"" + repoName + "\"}";
        }
        int pt = estimateTokens(lastUserMsg + request.systemPrompt());
        int ct = estimateTokens(json);
        return new LlmResponse(name(), activeModel(), json, null, pt, ct, pt + ct, true);
    }

    private String synthesizeSummary(String prompt, Map<String, Object> ctx) {
        String repo = stringVal(ctx, "fullName", "");
        if (!repo.isEmpty()) {
            return String.format(
                    "Summary for %s: Primary language is %s with %s stars, %s forks, and %s open issues. "
                            + "License: %s. The repository appears %s for engineering evaluation. "
                            + "Next recommended step: validate structured findings and generate the final report.",
                    repo,
                    stringVal(ctx, "primaryLanguage", "Unknown"),
                    ctx.getOrDefault("stars", 0),
                    ctx.getOrDefault("forks", 0),
                    ctx.getOrDefault("openIssues", 0),
                    stringVal(ctx, "license", "Unspecified"),
                    intVal(ctx, "stars", 0) > 100 ? "well-adopted and suitable" : "promising"
            );
        }
        return "Mock LLM synthesis completed. Prompt length: " + prompt.length()
                + " chars. Key excerpt: " + truncate(prompt.replaceAll("\\s+", " ").trim(), 220);
    }

    private String assessHealth(int stars, int openIssues) {
        if (stars <= 0) return "Early / Low Signal";
        double ratio = (double) openIssues / Math.max(1, stars);
        if (ratio < 0.03) return "Healthy (low issue-to-star ratio)";
        if (ratio < 0.1) return "Active (moderate backlog)";
        return "High issue volume — triage recommended";
    }

    private String extractMathExpression(String text) {
        var matcher = java.util.regex.Pattern.compile("([\\d()]+(?:\\s*[+\\-*/%^]\\s*[\\d().]+)+)").matcher(text);
        return matcher.find() ? matcher.group(1).trim() : null;
    }

    private String stringVal(Map<String, Object> map, String key, String fallback) {
        Object v = map.get(key);
        return (v == null || v.toString().isBlank()) ? fallback : v.toString();
    }

    private int intVal(Map<String, Object> map, String key, int fallback) {
        Object v = map.get(key);
        if (v instanceof Number n) return n.intValue();
        try {
            return v == null ? fallback : Integer.parseInt(v.toString());
        } catch (Exception e) {
            return fallback;
        }
    }

    private int estimateTokens(String text) {
        if (text == null || text.isEmpty()) return 0;
        return Math.max(12, text.length() / 4);
    }

    private String truncate(String s, int max) {
        if (s == null) return "";
        return s.length() > max ? s.substring(0, max) + "..." : s;
    }
}
