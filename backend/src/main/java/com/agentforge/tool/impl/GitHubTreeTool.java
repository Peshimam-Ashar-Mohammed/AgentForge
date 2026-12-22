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
public class GitHubTreeTool implements Tool {

    private final AppProperties properties;
    private final SsrfValidator ssrfValidator;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;

    public GitHubTreeTool(AppProperties properties, SsrfValidator ssrfValidator, ObjectMapper objectMapper) {
        this.properties = properties;
        this.ssrfValidator = ssrfValidator;
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(8)).followRedirects(HttpClient.Redirect.NEVER).build();
    }

    @Override
    public ToolDefinition definition() {
        return new ToolDefinition(
                "github_tree",
                "Retrieves the actual repository file tree via the official GitHub Git Trees REST API.",
                "integration",
                false,
                List.of(
                        new ToolInputField("repoUrl", "string", "GitHub URL or owner/repo", true, null),
                        new ToolInputField("branch", "string", "Branch name (defaults to default_branch)", false, null),
                        new ToolInputField("maxEntries", "number", "Max entries to return (1-200)", false, 100),
                        new ToolInputField("includeBlobsOnly", "boolean", "Only return files (blobs)", false, true)
                ),
                "Read-only api.github.com request. Caps returned entries and fails honestly on API errors."
        );
    }

    @Override
    public Map<String, Object> execute(Map<String, Object> arguments) throws Exception {
        String[] ownerRepo = ssrfValidator.parseGitHubOwnerRepo(arguments.get("repoUrl").toString());
        String owner = ownerRepo[0], repo = ownerRepo[1];
        String baseUrl = properties.getGithub().getApiBaseUrl().replaceAll("/+$", "");

        String branch = arguments.get("branch") == null ? "" : arguments.get("branch").toString().trim();
        if (branch.isEmpty()) {
            Map<String, Object> meta = fetchJson(baseUrl + "/repos/" + owner + "/" + repo);
            branch = String.valueOf(meta.getOrDefault("default_branch", "main"));
        }
        String encodedBranch = URLEncoder.encode(branch, StandardCharsets.UTF_8);
        Map<String, Object> treeResp = fetchJson(baseUrl + "/repos/" + owner + "/" + repo + "/git/trees/" + encodedBranch + "?recursive=1");

        boolean blobsOnly = Boolean.parseBoolean(arguments.getOrDefault("includeBlobsOnly", true).toString());
        int maxEntries = Math.max(1, Math.min(200, (int) Double.parseDouble(arguments.getOrDefault("maxEntries", 100).toString())));

        @SuppressWarnings("unchecked")
        List<Map<String, Object>> rawTree = (List<Map<String, Object>>) treeResp.getOrDefault("tree", List.of());
        List<Map<String, Object>> files = new ArrayList<>();
        int totalMatching = 0;
        for (Map<String, Object> item : rawTree) {
            if (blobsOnly && !"blob".equals(item.get("type"))) continue;
            totalMatching++;
            if (files.size() < maxEntries) {
                files.add(Map.of(
                        "path", String.valueOf(item.getOrDefault("path", "")),
                        "type", String.valueOf(item.getOrDefault("type", "")),
                        "size", item.getOrDefault("size", 0)
                ));
            }
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("source", "github_api");
        out.put("fullName", owner + "/" + repo);
        out.put("branch", branch);
        out.put("totalEntries", totalMatching);
        out.put("truncated", totalMatching > maxEntries || Boolean.TRUE.equals(treeResp.get("truncated")));
        out.put("files", files);
        return out;
    }

    private Map<String, Object> fetchJson(String url) throws Exception {
        HttpRequest.Builder req = HttpRequest.newBuilder(URI.create(url))
                .GET().timeout(Duration.ofSeconds(12))
                .header("Accept", "application/vnd.github+json")
                .header("X-GitHub-Api-Version", "2022-11-28")
                .header("User-Agent", "AgentForge/0.2");
        String token = properties.getGithub().getToken();
        if (token != null && !token.isBlank()) req.header("Authorization", "Bearer " + token.trim());
        HttpResponse<String> resp = httpClient.send(req.build(), HttpResponse.BodyHandlers.ofString());
        if (resp.statusCode() < 200 || resp.statusCode() >= 300) {
            throw new RuntimeException("GitHub API HTTP " + resp.statusCode() + " for " + url);
        }
        return objectMapper.readValue(resp.body(), new TypeReference<>() {});
    }
}
