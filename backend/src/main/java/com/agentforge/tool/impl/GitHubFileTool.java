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
public class GitHubFileTool implements Tool {

    private static final int DEFAULT_MAX_BYTES = 24_000;
    private static final int HARD_MAX_BYTES = 100_000;
    private final AppProperties properties;
    private final SsrfValidator ssrfValidator;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;

    public GitHubFileTool(AppProperties properties, SsrfValidator ssrfValidator, ObjectMapper objectMapper) {
        this.properties = properties;
        this.ssrfValidator = ssrfValidator;
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(8)).followRedirects(HttpClient.Redirect.NEVER).build();
    }

    @Override
    public ToolDefinition definition() {
        return new ToolDefinition(
                "github_file",
                "Reads the actual text content of a single file from a GitHub repository via the official Contents API.",
                "integration",
                false,
                List.of(
                        new ToolInputField("repoUrl", "string", "GitHub URL or owner/repo", true, null),
                        new ToolInputField("path", "string", "Relative file path (e.g. Interpreter.java)", true, null),
                        new ToolInputField("ref", "string", "Optional branch, tag, or commit SHA", false, null),
                        new ToolInputField("maxBytes", "number", "Max UTF-8 chars returned (default 24000, max 100000)", false, DEFAULT_MAX_BYTES)
                ),
                "Read-only api.github.com request. Rejects path traversal and caps decoded file size."
        );
    }

    @Override
    public Map<String, Object> execute(Map<String, Object> arguments) throws Exception {
        String[] ownerRepo = ssrfValidator.parseGitHubOwnerRepo(arguments.get("repoUrl").toString());
        String owner = ownerRepo[0], repo = ownerRepo[1];
        String relPath = arguments.get("path").toString().trim().replaceAll("^/+", "");
        if (relPath.isEmpty() || relPath.contains("..")) {
            throw new IllegalArgumentException("Invalid file path");
        }
        String encodedPath = Arrays.stream(relPath.split("/"))
                .map(seg -> URLEncoder.encode(seg, StandardCharsets.UTF_8).replace("+", "%20"))
                .reduce((a, b) -> a + "/" + b)
                .orElse(relPath);

        String baseUrl = properties.getGithub().getApiBaseUrl().replaceAll("/+$", "");
        String ref = arguments.get("ref") == null ? "" : arguments.get("ref").toString().trim();
        String url = baseUrl + "/repos/" + owner + "/" + repo + "/contents/" + encodedPath
                + (ref.isEmpty() ? "" : "?ref=" + URLEncoder.encode(ref, StandardCharsets.UTF_8));

        HttpRequest.Builder req = HttpRequest.newBuilder(URI.create(url))
                .GET().timeout(Duration.ofSeconds(12))
                .header("Accept", "application/vnd.github+json")
                .header("X-GitHub-Api-Version", "2022-11-28")
                .header("User-Agent", "AgentForge/0.2");
        String token = properties.getGithub().getToken();
        if (token != null && !token.isBlank()) req.header("Authorization", "Bearer " + token.trim());

        HttpResponse<String> resp = httpClient.send(req.build(), HttpResponse.BodyHandlers.ofString());
        if (resp.statusCode() < 200 || resp.statusCode() >= 300) {
            throw new RuntimeException("GitHub API HTTP " + resp.statusCode() + " reading '" + relPath + "'");
        }
        Map<String, Object> data = objectMapper.readValue(resp.body(), new TypeReference<>() {});
        Object encoded = data.get("content");
        if (!"base64".equals(data.get("encoding")) || encoded == null) {
            throw new RuntimeException("File '" + relPath + "' could not be decoded as UTF-8 text.");
        }
        String clean = encoded.toString().replaceAll("\\s+", "");
        String decoded = new String(Base64.getDecoder().decode(clean), StandardCharsets.UTF_8);
        int maxBytes = Math.max(500, Math.min(HARD_MAX_BYTES, (int) Double.parseDouble(arguments.getOrDefault("maxBytes", DEFAULT_MAX_BYTES).toString())));
        boolean truncated = decoded.length() > maxBytes;

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("source", "github_api");
        out.put("fullName", owner + "/" + repo);
        out.put("path", data.getOrDefault("path", relPath));
        out.put("sha", data.getOrDefault("sha", ""));
        out.put("size", data.getOrDefault("size", decoded.length()));
        out.put("truncated", truncated);
        out.put("content", truncated ? decoded.substring(0, maxBytes) + "\n...[truncated]" : decoded);
        return out;
    }
}
