package com.agentforge.tool.impl;

import com.agentforge.tool.SsrfValidator;
import com.agentforge.tool.ToolModels.Tool;
import com.agentforge.tool.ToolModels.ToolDefinition;
import com.agentforge.tool.ToolModels.ToolInputField;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@Component
public class HttpGetTool implements Tool {

    private static final int MAX_BODY_CHARS = 12_000;
    private final SsrfValidator ssrfValidator;
    private final HttpClient httpClient;

    public HttpGetTool(SsrfValidator ssrfValidator) {
        this.ssrfValidator = ssrfValidator;
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(8))
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
    }

    @Override
    public ToolDefinition definition() {
        return new ToolDefinition(
                "http_get",
                "Performs a read-only HTTP GET request strictly against explicitly allowlisted safe URLs with SSRF protection.",
                "network",
                false,
                List.of(
                        new ToolInputField("url", "string", "HTTPS/HTTP URL on an allowlisted domain", true, null),
                        new ToolInputField("timeoutSeconds", "number", "Request timeout (1-20 seconds)", false, 10)
                ),
                "Blocks localhost, private IPs, cloud metadata hosts, redirects, and any domain outside AGENTFORGE_ALLOWED_HTTP_DOMAINS."
        );
    }

    @Override
    public Map<String, Object> execute(Map<String, Object> arguments) throws Exception {
        String rawUrl = arguments.get("url").toString();
        URI uri = ssrfValidator.validateHttpUrl(rawUrl);
        int timeoutSec = Math.max(1, Math.min(20, (int) Double.parseDouble(arguments.getOrDefault("timeoutSeconds", 10).toString())));

        HttpRequest request = HttpRequest.newBuilder(uri)
                .GET()
                .timeout(Duration.ofSeconds(timeoutSec))
                .header("User-Agent", "AgentForge/0.1")
                .header("Accept", "application/json, text/plain;q=0.9, */*;q=0.5")
                .build();

        HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
        String body = response.body() == null ? "" : response.body();
        boolean truncated = body.length() > MAX_BODY_CHARS;
        if (truncated) {
            body = body.substring(0, MAX_BODY_CHARS);
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("url", uri.toString());
        out.put("statusCode", response.statusCode());
        out.put("contentType", response.headers().firstValue("content-type").orElse("unknown"));
        out.put("bodyLength", response.body() == null ? 0 : response.body().length());
        out.put("truncated", truncated);
        out.put("body", body);
        return out;
    }
}
