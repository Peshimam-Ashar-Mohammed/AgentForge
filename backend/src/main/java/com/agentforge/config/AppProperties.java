package com.agentforge.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

@ConfigurationProperties(prefix = "agentforge")
public class AppProperties {

    private Jwt jwt = new Jwt();
    private Cors cors = new Cors();
    private Llm llm = new Llm();
    private Github github = new Github();
    private Security security = new Security();
    private Execution execution = new Execution();

    public Jwt getJwt() { return jwt; }
    public void setJwt(Jwt jwt) { this.jwt = jwt; }
    public Cors getCors() { return cors; }
    public void setCors(Cors cors) { this.cors = cors; }
    public Llm getLlm() { return llm; }
    public void setLlm(Llm llm) { this.llm = llm; }
    public Github getGithub() { return github; }
    public void setGithub(Github github) { this.github = github; }
    public Security getSecurity() { return security; }
    public void setSecurity(Security security) { this.security = security; }
    public Execution getExecution() { return execution; }
    public void setExecution(Execution execution) { this.execution = execution; }

    public static class Jwt {
        private String secret = "dev-only-change-me-agentforge-jwt-secret-key-2026-secure";
        private long expirationMinutes = 720;

        public String getSecret() { return secret; }
        public void setSecret(String secret) { this.secret = secret; }
        public long getExpirationMinutes() { return expirationMinutes; }
        public void setExpirationMinutes(long expirationMinutes) { this.expirationMinutes = expirationMinutes; }
    }

    public static class Cors {
        private String allowedOrigins = "http://localhost:5173,http://localhost:3000";

        public String getAllowedOrigins() { return allowedOrigins; }
        public void setAllowedOrigins(String allowedOrigins) { this.allowedOrigins = allowedOrigins; }
        public List<String> getAllowedOriginList() {
            return splitCsv(allowedOrigins);
        }
    }

    public static class Llm {
        private String provider = "auto";
        private String baseUrl = "https://api.openai.com/v1";
        private String apiKey = "";
        private String model = "gpt-4o-mini";
        private int timeoutSeconds = 45;

        public String getProvider() { return provider; }
        public void setProvider(String provider) { this.provider = provider; }
        public String getBaseUrl() { return baseUrl; }
        public void setBaseUrl(String baseUrl) { this.baseUrl = baseUrl; }
        public String getApiKey() { return apiKey; }
        public void setApiKey(String apiKey) { this.apiKey = apiKey; }
        public String getModel() { return model; }
        public void setModel(String model) { this.model = model; }
        public int getTimeoutSeconds() { return timeoutSeconds; }
        public void setTimeoutSeconds(int timeoutSeconds) { this.timeoutSeconds = timeoutSeconds; }

        public boolean hasApiKey() {
            return apiKey != null && !apiKey.isBlank();
        }
    }

    public static class Github {
        private String apiBaseUrl = "https://api.github.com";
        private String token = "";
        private boolean allowMockFallback = true;

        public String getApiBaseUrl() { return apiBaseUrl; }
        public void setApiBaseUrl(String apiBaseUrl) { this.apiBaseUrl = apiBaseUrl; }
        public String getToken() { return token; }
        public void setToken(String token) { this.token = token; }
        public boolean isAllowMockFallback() { return allowMockFallback; }
        public void setAllowMockFallback(boolean allowMockFallback) { this.allowMockFallback = allowMockFallback; }
    }

    public static class Security {
        private String allowedHttpDomains = "api.github.com,raw.githubusercontent.com,httpbin.org,jsonplaceholder.typicode.com";
        private boolean seedDemoAdmin = true;
        private String demoAdminEmail = "admin@agentforge.local";
        private String demoAdminPassword = "AgentForge!2026";

        public String getAllowedHttpDomains() { return allowedHttpDomains; }
        public void setAllowedHttpDomains(String allowedHttpDomains) { this.allowedHttpDomains = allowedHttpDomains; }
        public List<String> getAllowedHttpDomainList() {
            return splitCsv(allowedHttpDomains);
        }
        public boolean isSeedDemoAdmin() { return seedDemoAdmin; }
        public void setSeedDemoAdmin(boolean seedDemoAdmin) { this.seedDemoAdmin = seedDemoAdmin; }
        public String getDemoAdminEmail() { return demoAdminEmail; }
        public void setDemoAdminEmail(String demoAdminEmail) { this.demoAdminEmail = demoAdminEmail; }
        public String getDemoAdminPassword() { return demoAdminPassword; }
        public void setDemoAdminPassword(String demoAdminPassword) { this.demoAdminPassword = demoAdminPassword; }
    }

    public static class Execution {
        private int corePoolSize = 4;
        private int maxPoolSize = 8;
        private int defaultMaxSteps = 8;
        private int defaultMaxDurationSeconds = 120;
        private int defaultTokenBudget = 8000;

        public int getCorePoolSize() { return corePoolSize; }
        public void setCorePoolSize(int corePoolSize) { this.corePoolSize = corePoolSize; }
        public int getMaxPoolSize() { return maxPoolSize; }
        public void setMaxPoolSize(int maxPoolSize) { this.maxPoolSize = maxPoolSize; }
        public int getDefaultMaxSteps() { return defaultMaxSteps; }
        public void setDefaultMaxSteps(int defaultMaxSteps) { this.defaultMaxSteps = defaultMaxSteps; }
        public int getDefaultMaxDurationSeconds() { return defaultMaxDurationSeconds; }
        public void setDefaultMaxDurationSeconds(int defaultMaxDurationSeconds) { this.defaultMaxDurationSeconds = defaultMaxDurationSeconds; }
        public int getDefaultTokenBudget() { return defaultTokenBudget; }
        public void setDefaultTokenBudget(int defaultTokenBudget) { this.defaultTokenBudget = defaultTokenBudget; }
    }

    private static List<String> splitCsv(String raw) {
        if (raw == null || raw.isBlank()) {
            return new ArrayList<>();
        }
        return Arrays.stream(raw.split(","))
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .toList();
    }
}
