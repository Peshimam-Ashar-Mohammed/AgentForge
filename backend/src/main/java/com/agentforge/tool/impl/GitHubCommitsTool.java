package com.agentforge.tool.impl;

import com.agentforge.config.AppProperties;
import com.agentforge.tool.SsrfValidator;
import com.agentforge.tool.ToolModels.Tool;
import com.agentforge.tool.ToolModels.ToolDefinition;
import com.agentforge.tool.ToolModels.ToolInputField;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.*;

@Component
public class GitHubCommitsTool implements Tool {

    private final AppProperties properties;
    private final SsrfValidator ssrfValidator;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;

    public GitHubCommitsTool(AppProperties properties, SsrfValidator ssrfValidator, ObjectMapper objectMapper) {
        this.properties = properties;
        this.ssrfValidator = ssrfValidator;
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(8)).followRedirects(HttpClient.Redirect.NEVER).build();
    }

    @Override
    public ToolDefinition definition() {
        return new ToolDefinition(
                "github_commits",
                "Retrieves recent commit history for a GitHub repository via the official Commits API.",
                "integration",
                false,
                List.of(
                        new ToolInputField("repoUrl", "string", "GitHub URL or owner/repo", true, null),
                        new ToolInputField("perPage", "number", "Commits to retrieve (1-30)", false, 10),
                        new ToolInputField("ref", "string", "Optional branch, tag, or SHA", false, null)
                ),
                "Read-only api.github.com request."
        );
    }

    @Override
    @SuppressWarnings("unchecked")
    public Map<String, Object> execute(Map<String, Object> arguments) throws Exception {
        String[] ownerRepo = ssrfValidator.parseGitHubOwnerRepo(arguments.get("repoUrl").toString());
        String owner = ownerRepo[0], repo = ownerRepo[1];
        int perPage = Math.max(1, Math.min(30, (int) Double.parseDouble(arguments.getOrDefault("perPage", 10).toString())));
        String ref = arguments.get("ref") == null ? "" : arguments.get("ref").toString().trim();

        String baseUrl = properties.getGithub().getApiBaseUrl().replaceAll("/+$", "");
        String url = baseUrl + "/repos/" + owner + "/" + repo + "/commits?per_page=" + perPage
                + (ref.isEmpty() ? "" : "&sha=" + URLEncoder.encode(ref, StandardCharsets.UTF_8));

        HttpRequest.Builder req = HttpRequest.newBuilder(URI.create(url))
                .GET().timeout(Duration.ofSeconds(12))
                .header("Accept", "application/vnd.github+json")
                .header("X-GitHub-Api-Version", "2022-11-28")
                .header("User-Agent", "AgentForge/0.2");
        String token = properties.getGithub().getToken();
        if (token != null && !token.isBlank()) req.header("Authorization", "Bearer " + token.trim());

        HttpResponse<String> resp = httpClient.send(req.build(), HttpResponse.BodyHandlers.ofString());
        if (resp.statusCode() < 200 || resp.statusCode() >= 300) {
            throw new RuntimeException("GitHub API HTTP " + resp.statusCode() + " fetching commits");
        }
        List<Map<String, Object>> raw = objectMapper.readValue(resp.body(), new TypeReference<>() {});
        List<Map<String, Object>> commits = new ArrayList<>();
        for (Map<String, Object> c : raw) {
            Map<String, Object> commitObj = (Map<String, Object>) c.getOrDefault("commit", Map.of());
            Map<String, Object> authorObj = (Map<String, Object>) commitObj.getOrDefault("author", Map.of());
            String fullMsg = String.valueOf(commitObj.getOrDefault("message", ""));
            String sha = String.valueOf(c.getOrDefault("sha", ""));
            commits.add(Map.of(
                    "sha", sha.length() > 7 ? sha.substring(0, 7) : sha,
                    "message", fullMsg.split("\\R")[0],
                    "author", String.valueOf(authorObj.getOrDefault("name", "unknown")),
                    "date", String.valueOf(authorObj.getOrDefault("date", ""))
            ));
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("source", "github_api");
        out.put("fullName", owner + "/" + repo);
        out.put("count", commits.size());
        out.put("commits", commits);
        return out;
    }
}
