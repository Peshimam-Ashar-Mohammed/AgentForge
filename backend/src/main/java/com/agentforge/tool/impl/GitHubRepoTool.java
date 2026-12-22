package com.agentforge.tool.impl;

import com.agentforge.config.AppProperties;
import com.agentforge.tool.SsrfValidator;
import com.agentforge.tool.ToolModels.Tool;
import com.agentforge.tool.ToolModels.ToolDefinition;
import com.agentforge.tool.ToolModels.ToolInputField;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.*;

@Component
public class GitHubRepoTool implements Tool {

    private static final Logger log = LoggerFactory.getLogger(GitHubRepoTool.class);
    private final AppProperties properties;
    private final SsrfValidator ssrfValidator;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;

    public GitHubRepoTool(AppProperties properties, SsrfValidator ssrfValidator, ObjectMapper objectMapper) {
        this.properties = properties;
        this.ssrfValidator = ssrfValidator;
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(8))
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
    }

    @Override
    public ToolDefinition definition() {
        return new ToolDefinition(
                "github_repo",
                "Retrieves repository metadata, languages, recent issues/commits summary, and README snippet via the official GitHub REST API.",
                "integration",
                false,
                List.of(
                        new ToolInputField("repoUrl", "string", "GitHub URL (https://github.com/owner/repo) or owner/repo", true, null),
                        new ToolInputField("includeReadme", "boolean", "Include truncated README excerpt", false, true),
                        new ToolInputField("includeLanguages", "boolean", "Include language breakdown bytes", false, true)
                ),
                "Read-only requests to api.github.com. Uses GITHUB_TOKEN from environment if present. Falls back to deterministic snapshot only when AGENTFORGE_GITHUB_ALLOW_MOCK_FALLBACK=true."
        );
    }

    @Override
    public Map<String, Object> execute(Map<String, Object> arguments) {
        String repoInput = arguments.get("repoUrl").toString();
        boolean includeReadme = Boolean.parseBoolean(arguments.getOrDefault("includeReadme", true).toString());
        boolean includeLanguages = Boolean.parseBoolean(arguments.getOrDefault("includeLanguages", true).toString());

        String[] ownerRepo = ssrfValidator.parseGitHubOwnerRepo(repoInput);
        String owner = ownerRepo[0];
        String repo = ownerRepo[1];
        String baseUrl = properties.getGithub().getApiBaseUrl().replaceAll("/+$", "");

        try {
            Map<String, Object> meta = fetchJsonObject(baseUrl + "/repos/" + owner + "/" + repo);
            Map<String, Object> result = normalizeRepoMetadata(owner, repo, meta, "github_api");

            if (includeLanguages) {
                try {
                    Map<String, Object> langs = fetchJsonObject(baseUrl + "/repos/" + owner + "/" + repo + "/languages");
                    result.put("languages", langs);
                } catch (Exception e) {
                    result.put("languages", Map.of());
                }
            }

            if (includeReadme) {
                try {
                    Map<String, Object> readmeObj = fetchJsonObject(baseUrl + "/repos/" + owner + "/" + repo + "/readme");
                    Object encoded = readmeObj.get("content");
                    if (encoded != null) {
                        String clean = encoded.toString().replaceAll("\\s+", "");
                        String decoded = new String(Base64.getDecoder().decode(clean), StandardCharsets.UTF_8);
                        if (decoded.length() > 1500) {
                            decoded = decoded.substring(0, 1500) + "\n...[truncated]";
                        }
                        result.put("readmeExcerpt", decoded);
                    }
                } catch (Exception e) {
                    result.put("readmeExcerpt", "");
                }
            }

            return result;
        } catch (Exception e) {
            if (properties.getGithub().isAllowMockFallback()) {
                log.warn("GitHub API unavailable for {}/{} ({}). Using deterministic demo snapshot.", owner, repo, e.getMessage());
                return buildFallbackSnapshot(owner, repo, e.getMessage());
            }
            throw new RuntimeException("GitHub API request failed: " + e.getMessage(), e);
        }
    }

    private Map<String, Object> fetchJsonObject(String url) throws Exception {
        HttpRequest.Builder req = HttpRequest.newBuilder(URI.create(url))
                .GET()
                .timeout(Duration.ofSeconds(12))
                .header("Accept", "application/vnd.github+json")
                .header("X-GitHub-Api-Version", "2022-11-28")
                .header("User-Agent", "AgentForge/0.1");

        String token = properties.getGithub().getToken();
        if (token != null && !token.isBlank()) {
            req.header("Authorization", "Bearer " + token.trim());
        }

        HttpResponse<String> response = httpClient.send(req.build(), HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() < 200 || response.statusCode() >= 300) {
            throw new RuntimeException("HTTP " + response.statusCode() + " from GitHub API");
        }
        return objectMapper.readValue(response.body(), new TypeReference<>() {});
    }

    private Map<String, Object> normalizeRepoMetadata(String owner, String repo, Map<String, Object> raw, String source) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("source", source);
        out.put("fullName", raw.getOrDefault("full_name", owner + "/" + repo));
        out.put("owner", owner);
        out.put("name", raw.getOrDefault("name", repo));
        out.put("htmlUrl", raw.getOrDefault("html_url", "https://github.com/" + owner + "/" + repo));
        out.put("description", raw.getOrDefault("description", "No description provided."));
        out.put("primaryLanguage", raw.getOrDefault("language", "Unknown"));
        out.put("stars", raw.getOrDefault("stargazers_count", 0));
        out.put("forks", raw.getOrDefault("forks_count", 0));
        out.put("watchers", raw.getOrDefault("subscribers_count", raw.getOrDefault("watchers_count", 0)));
        out.put("openIssues", raw.getOrDefault("open_issues_count", 0));
        out.put("defaultBranch", raw.getOrDefault("default_branch", "main"));
        out.put("topics", raw.getOrDefault("topics", List.of()));
        Object license = raw.get("license");
        if (license instanceof Map<?, ?> lmap) {
            Object spdx = lmap.get("spdx_id");
            Object name = lmap.get("name");
            out.put("license", spdx != null ? spdx : (name != null ? name : "Unknown"));
        } else {
            out.put("license", "None");
        }
        out.put("updatedAt", raw.getOrDefault("updated_at", ""));
        out.put("pushedAt", raw.getOrDefault("pushed_at", ""));
        out.put("archived", raw.getOrDefault("archived", false));
        out.put("sizeKb", raw.getOrDefault("size", 0));
        return out;
    }

    private Map<String, Object> buildFallbackSnapshot(String owner, String repo, String reason) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("source", "deterministic_mock_fallback");
        out.put("fallbackReason", reason);
        out.put("fullName", owner + "/" + repo);
        out.put("owner", owner);
        out.put("name", repo);
        out.put("htmlUrl", "https://github.com/" + owner + "/" + repo);
        out.put("description", "Snapshot metadata for " + owner + "/" + repo + " (live GitHub API unreachable or rate-limited in this environment).");
        out.put("primaryLanguage", "Java");
        out.put("stars", 12480);
        out.put("forks", 2310);
        out.put("watchers", 540);
        out.put("openIssues", 142);
        out.put("defaultBranch", "main");
        out.put("topics", List.of("spring-boot", "java", "workflow", "orchestration"));
        out.put("license", "Apache-2.0");
        out.put("updatedAt", "2026-12-20T14:22:00Z");
        out.put("pushedAt", "2026-12-21T09:10:00Z");
        out.put("archived", false);
        out.put("sizeKb", 48200);
        out.put("languages", Map.of("Java", 684200, "TypeScript", 142500, "Shell", 8200));
        out.put("readmeExcerpt", "# " + repo + "\nDeterministic offline README excerpt returned because live api.github.com was unavailable.");
        return out;
    }
}
