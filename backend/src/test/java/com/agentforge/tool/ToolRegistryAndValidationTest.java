package com.agentforge.tool;

import com.agentforge.config.AppProperties;
import com.agentforge.tool.ToolModels.ToolResult;
import com.agentforge.tool.impl.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class ToolRegistryAndValidationTest {

    private ToolRegistry registry;
    private SsrfValidator ssrfValidator;

    @BeforeEach
    void setUp() {
        AppProperties props = new AppProperties();
        props.getSecurity().setAllowedHttpDomains("api.github.com,example.org");
        ssrfValidator = new SsrfValidator(props);
        ObjectMapper mapper = new ObjectMapper();
        registry = new ToolRegistry(List.of(
                new CalculatorTool(),
                new DateTimeTool(),
                new HttpGetTool(ssrfValidator),
                new GitHubRepoTool(props, ssrfValidator, mapper),
                new TextJsonTool(mapper),
                new WorkflowLogTool()
        ));
    }

    @Test
    void calculatorEvaluatesSafely() {
        ToolResult res = registry.execute("calculator", Map.of("expression", "(120 + 80) * 3 / 4", "precision", 2));
        assertTrue(res.success());
        assertEquals(150.0, res.output().get("result"));
        assertEquals("150", res.output().get("formatted"));
    }

    @Test
    void calculatorRejectsDivisionByZeroAndCodeInjection() {
        assertFalse(registry.execute("calculator", Map.of("expression", "10 / 0")).success());
        assertFalse(registry.execute("calculator", Map.of("expression", "Runtime.getRuntime()")).success());
    }

    @Test
    void datetimeNowAndDiffWork() {
        ToolResult now = registry.execute("datetime", Map.of("operation", "now", "timezone", "UTC"));
        assertTrue(now.success());
        assertNotNull(now.output().get("iso"));

        ToolResult diff = registry.execute("datetime", Map.of(
                "operation", "diff",
                "timestamp", "2026-01-01T00:00:00Z",
                "otherTimestamp", "2026-01-04T00:00:00Z"
        ));
        assertTrue(diff.success());
        assertEquals(3L, diff.output().get("days"));
    }

    @Test
    void textJsonExtractAndValidate() {
        ToolResult extract = registry.execute("text_json", Map.of(
                "operation", "extract",
                "input", "{\"repo\":{\"stars\":42,\"name\":\"demo\"}}",
                "path", "repo.stars"
        ));
        assertTrue(extract.success());
        assertEquals(true, extract.output().get("found"));
        assertEquals(42, extract.output().get("value"));

        ToolResult invalid = registry.execute("text_json", Map.of(
                "operation", "validate_json",
                "input", "{not json}"
        ));
        assertFalse(invalid.success());
    }

    @Test
    void ssrfValidatorBlocksUnsafeHostsAndAllowsConfiguredDomains() {
        assertThrows(IllegalArgumentException.class, () -> ssrfValidator.validateHttpUrl("http://localhost:8080/actuator"));
        assertThrows(IllegalArgumentException.class, () -> ssrfValidator.validateHttpUrl("http://127.0.0.1/secret"));
        assertThrows(IllegalArgumentException.class, () -> ssrfValidator.validateHttpUrl("http://169.254.169.254/latest/meta-data/"));
        assertThrows(IllegalArgumentException.class, () -> ssrfValidator.validateHttpUrl("https://evil.invalid/steal"));
        assertThrows(IllegalArgumentException.class, () -> ssrfValidator.validateHttpUrl("file:///etc/passwd"));
        assertDoesNotThrow(() -> ssrfValidator.validateHttpUrl("https://api.github.com/repos/spring-projects/spring-boot"));
    }

    @Test
    void gitHubUrlParserHandlesBothFormats() {
        assertArrayEquals(new String[]{"spring-projects", "spring-boot"},
                ssrfValidator.parseGitHubOwnerRepo("https://github.com/spring-projects/spring-boot.git"));
        assertArrayEquals(new String[]{"openai", "tiktoken"},
                ssrfValidator.parseGitHubOwnerRepo("openai/tiktoken"));
        assertThrows(IllegalArgumentException.class,
                () -> ssrfValidator.parseGitHubOwnerRepo("https://evil.com/owner/repo"));
    }

    @Test
    void registryValidatesRequiredArgumentsAndUnknownTools() {
        ToolResult missing = registry.execute("calculator", Map.of());
        assertFalse(missing.success());
        assertTrue(missing.error().contains("expression"));

        ToolResult unknown = registry.execute("rm_rf_tool", Map.of());
        assertFalse(unknown.success());
        assertTrue(unknown.error().contains("Unknown tool"));
    }
}
