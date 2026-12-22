package com.agentforge.web;

import com.agentforge.config.AppProperties;
import com.agentforge.domain.AuditLog;
import com.agentforge.llm.LlmProviderRouter;
import com.agentforge.repository.AuditLogRepository;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/v1/settings")
public class SettingsController {

    private final AppProperties properties;
    private final LlmProviderRouter llmProviderRouter;
    private final AuditLogRepository auditLogRepository;

    public SettingsController(AppProperties properties,
                              LlmProviderRouter llmProviderRouter,
                              AuditLogRepository auditLogRepository) {
        this.properties = properties;
        this.llmProviderRouter = llmProviderRouter;
        this.auditLogRepository = auditLogRepository;
    }

    @GetMapping
    public Map<String, Object> getSettings() {
        Map<String, Object> llm = new LinkedHashMap<>();
        llm.put("configuredMode", properties.getLlm().getProvider());
        try {
            var resolved = llmProviderRouter.resolve();
            llm.put("activeProvider", resolved.name());
            llm.put("activeModel", resolved.activeModel());
            llm.put("mockMode", "mock".equalsIgnoreCase(resolved.name()));
            llm.put("error", null);
        } catch (Exception e) {
            llm.put("activeProvider", "misconfigured");
            llm.put("activeModel", "");
            llm.put("mockMode", false);
            llm.put("error", e.getMessage());
        }
        llm.put("apiKeyConfigured", properties.getLlm().hasApiKey());
        llm.put("baseUrl", properties.getLlm().getBaseUrl());
        llm.put("timeoutSeconds", properties.getLlm().getTimeoutSeconds());

        Map<String, Object> security = new LinkedHashMap<>();
        security.put("allowedHttpDomains", properties.getSecurity().getAllowedHttpDomainList());
        security.put("ssrfProtection", true);
        security.put("shellExecutionPermitted", false);
        security.put("arbitraryCodeExecutionPermitted", false);
        security.put("githubTokenConfigured",
                properties.getGithub().getToken() != null && !properties.getGithub().getToken().isBlank());
        security.put("githubMockFallbackEnabled", properties.getGithub().isAllowMockFallback());

        Map<String, Object> defaults = new LinkedHashMap<>();
        defaults.put("defaultMaxSteps", properties.getExecution().getDefaultMaxSteps());
        defaults.put("defaultMaxDurationSeconds", properties.getExecution().getDefaultMaxDurationSeconds());
        defaults.put("defaultTokenBudget", properties.getExecution().getDefaultTokenBudget());

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("llm", llm);
        out.put("security", security);
        out.put("executionDefaults", defaults);
        return out;
    }

    @GetMapping("/audit-logs")
    @PreAuthorize("hasAnyRole('ADMIN','OPERATOR')")
    public List<AuditLog> getAuditLogs() {
        return auditLogRepository.findTop100ByOrderByCreatedAtDesc();
    }
}
