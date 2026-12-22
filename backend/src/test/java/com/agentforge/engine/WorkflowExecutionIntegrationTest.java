package com.agentforge.engine;

import com.agentforge.domain.*;
import com.agentforge.repository.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class WorkflowExecutionIntegrationTest {

    @Autowired private WorkflowRepository workflowRepository;
    @Autowired private ExecutionStepRepository stepRepository;
    @Autowired private ToolCallRecordRepository toolCallRepository;
    @Autowired private ApprovalRequestRepository approvalRepository;
    @Autowired private UserRepository userRepository;
    @Autowired private org.springframework.security.crypto.password.PasswordEncoder passwordEncoder;
    @Autowired private WorkflowExecutionEngine engine;
    @Autowired private MockMvc mockMvc;
    @Autowired private ObjectMapper objectMapper;

    @Test
    void gitHubDemoWorkflowGeneratesStructuredReport() {
        Workflow demo = workflowRepository.findFirstByDemoTrueOrderByCreatedAtAsc()
                .orElseThrow(() -> new AssertionError("Demo workflow should be seeded"));

        WorkflowExecution exec = engine.startExecution(
                demo,
                Map.of("repoUrl", "https://github.com/spring-projects/spring-boot"),
                "test@agentforge.local",
                false
        );

        assertEquals(Enums.ExecutionStatus.COMPLETED_MOCK, exec.getStatus(), "Mock runs must be marked COMPLETED_MOCK. Error: " + exec.getErrorMessage());
        assertNotNull(exec.getReportJson(), "Structured report JSON must be persisted");
        assertTrue(exec.getReportJson().contains("spring-projects/spring-boot"));
        assertTrue(exec.getTotalTokens() > 0);

        List<ExecutionStep> steps = stepRepository.findByExecutionIdOrderByStepOrderAsc(exec.getId());
        assertEquals(6, steps.size());
        assertTrue(steps.stream().allMatch(s -> s.getStatus() == Enums.StepStatus.COMPLETED));

        // Ensure AGENT_TASK and LLM_PROMPT persisted real resolved prompts in inputJson (never {})
        ExecutionStep agentStep = steps.get(2);
        assertNotNull(agentStep.getInputJson());
        assertTrue(agentStep.getInputJson().contains("prompt"));
        assertFalse(agentStep.getInputJson().equals("{}"));

        List<ToolCallRecord> calls = toolCallRepository.findByExecutionIdOrderByCreatedAtAsc(exec.getId());
        assertTrue(calls.size() >= 3);
    }

    @Test
    void filzaAuditWorkflowIsSeededWithRealGitHubTools() {
        Workflow filza = workflowRepository.findAll().stream()
                .filter(w -> w.getName().contains("Filza Interpreter"))
                .findFirst()
                .orElseThrow(() -> new AssertionError("Filza Interpreter audit workflow must be seeded"));
        assertTrue(filza.getStepsJson().contains("github_tree"));
        assertTrue(filza.getStepsJson().contains("github_file"));
        assertTrue(filza.getStepsJson().contains("Interpreter.java"));
        assertTrue(filza.getStepsJson().contains("Main.java"));
        assertTrue(filza.getStepsJson().contains("Value.java"));
        assertTrue(filza.getStepsJson().contains("ReadMe.txt"));
        assertTrue(filza.getStepsJson().contains("First.flz"));
    }

    @Test
    void explicitOpenAiProviderWithoutKeyRefusesSilentMockFallback() {
        com.agentforge.config.AppProperties props = new com.agentforge.config.AppProperties();
        props.getLlm().setProvider("openai");
        props.getLlm().setApiKey("");
        var router = new com.agentforge.llm.LlmProviderRouter(
                props,
                new com.agentforge.llm.MockLlmProvider(objectMapper),
                new com.agentforge.llm.OpenAiCompatibleLlmProvider(props, objectMapper)
        );
        assertThrows(IllegalStateException.class, router::resolve);
    }

    @Test
    void humanApprovalWorkflowPausesAndResumes() {
        Workflow approvalWf = workflowRepository.findAll().stream()
                .filter(w -> w.getName().contains("Human Approval"))
                .findFirst()
                .orElseThrow();

        WorkflowExecution paused = engine.startExecution(
                approvalWf,
                Map.of("serviceName", "edge-proxy", "instances", 2, "hourlyRate", 0.25),
                "operator@agentforge.local",
                false
        );
        assertEquals(Enums.ExecutionStatus.AWAITING_APPROVAL, paused.getStatus());

        List<ApprovalRequest> reqs = approvalRepository.findByExecutionIdOrderByRequestedAtAsc(paused.getId());
        assertEquals(1, reqs.size());
        assertEquals(Enums.ApprovalStatus.PENDING, reqs.get(0).getStatus());

        WorkflowExecution completed = engine.resumeAfterApproval(paused.getId(), true, "admin@agentforge.local", "Budget approved");
        assertEquals(Enums.ExecutionStatus.COMPLETED, completed.getStatus());
    }

    @Test
    void failingStepRetriesAndRecordsFailure() throws Exception {
        WorkflowStepDef badStep = new WorkflowStepDef(
                "bad_calc", "Broken Math Step", Enums.StepType.TOOL_CALL, "calculator",
                null, null, Map.of("expression", "10 / 0"), 2, false, "Intentional division by zero"
        );
        Workflow wf = new Workflow();
        wf.setName("Failure Retry Test");
        wf.setStepsJson(objectMapper.writeValueAsString(List.of(badStep)));
        wf.setStatus(Enums.WorkflowStatus.DRAFT);
        wf = workflowRepository.save(wf);

        WorkflowExecution exec = engine.startExecution(wf, Map.of(), "test@agentforge.local", false);
        assertEquals(Enums.ExecutionStatus.FAILED, exec.getStatus());

        ExecutionStep step = stepRepository.findByExecutionIdOrderByStepOrderAsc(exec.getId()).get(0);
        assertEquals(Enums.StepStatus.FAILED, step.getStatus());
        assertEquals(3, step.getAttemptCount()); // 1 initial + 2 retries
    }

    @Test
    void apiEndpointsRequireJwtAndReturnSeededData() throws Exception {
        mockMvc.perform(get("/api/v1/workflows")).andExpect(status().isForbidden());

        String loginRes = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"admin@agentforge.local\",\"password\":\"AgentForge!2026\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.token").isNotEmpty())
                .andReturn().getResponse().getContentAsString();

        String token = objectMapper.readTree(loginRes).path("token").asText();

        mockMvc.perform(get("/api/v1/workflows")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].name").isNotEmpty());

        mockMvc.perform(get("/api/v1/settings")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.llm.activeProvider").value("mock"))
                .andExpect(jsonPath("$.security.ssrfProtection").value(true));
    }

    @Test
    void conditionalBranchingRoutesTrueAndFalsePaths() {
        Workflow branchWf = workflowRepository.findAll().stream()
                .filter(w -> w.getName().contains("Conditional Triage"))
                .findFirst()
                .orElseThrow(() -> new AssertionError("Conditional branching demo workflow should be seeded"));

        WorkflowExecution highExec = engine.startExecution(
                branchWf, Map.of("repo", "spring-projects/spring-boot", "stars", 12480), "test@agentforge.local", false);
        assertEquals(Enums.ExecutionStatus.COMPLETED, highExec.getStatus());
        List<ExecutionStep> highSteps = stepRepository.findByExecutionIdOrderByStepOrderAsc(highExec.getId());
        assertEquals(Enums.StepStatus.COMPLETED, highSteps.get(1).getStatus()); // high_priority_log
        assertEquals(Enums.StepStatus.SKIPPED, highSteps.get(3).getStatus());   // standard_log skipped

        WorkflowExecution lowExec = engine.startExecution(
                branchWf, Map.of("repo", "acme/small-lib", "stars", 25), "test@agentforge.local", false);
        assertEquals(Enums.ExecutionStatus.COMPLETED, lowExec.getStatus());
        List<ExecutionStep> lowSteps = stepRepository.findByExecutionIdOrderByStepOrderAsc(lowExec.getId());
        assertEquals(Enums.StepStatus.SKIPPED, lowSteps.get(1).getStatus());   // high_priority_log skipped
        assertEquals(Enums.StepStatus.COMPLETED, lowSteps.get(3).getStatus()); // standard_log executed
    }

    @Test
    void viewerRoleIsForbiddenFromMutatingResources() throws Exception {
        if (!userRepository.existsByEmailIgnoreCase("viewer@agentforge.local")) {
            User viewer = new User();
            viewer.setEmail("viewer@agentforge.local");
            viewer.setDisplayName("Read Only Viewer");
            viewer.setPasswordHash(passwordEncoder.encode("ViewerPass!2026"));
            viewer.setRole(Enums.UserRole.VIEWER);
            viewer.setActive(true);
            userRepository.save(viewer);
        }

        String loginRes = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"viewer@agentforge.local\",\"password\":\"ViewerPass!2026\"}"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        String viewerToken = objectMapper.readTree(loginRes).path("token").asText();

        mockMvc.perform(get("/api/v1/workflows").header("Authorization", "Bearer " + viewerToken))
                .andExpect(status().isOk());

        mockMvc.perform(post("/api/v1/workflows")
                        .header("Authorization", "Bearer " + viewerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Blocked\",\"steps\":[]}"))
                .andExpect(status().isForbidden());

        mockMvc.perform(get("/api/v1/settings/audit-logs")
                        .header("Authorization", "Bearer " + viewerToken))
                .andExpect(status().isForbidden());
    }

    @Test
    void workflowCrudDuplicateAndRerunWorkEndToEnd() throws Exception {
        String loginRes = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"admin@agentforge.local\",\"password\":\"AgentForge!2026\"}"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        String token = objectMapper.readTree(loginRes).path("token").asText();

        String created = mockMvc.perform(post("/api/v1/workflows")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "name": "CRUD Smoke Workflow",
                                  "description": "Tests create, duplicate, run, rerun",
                                  "triggerType": "MANUAL",
                                  "status": "ACTIVE",
                                  "defaultInput": {"msg": "hello"},
                                  "steps": [
                                    {
                                      "id": "log_1",
                                      "name": "Log Message",
                                      "type": "TOOL_CALL",
                                      "toolName": "workflow_log",
                                      "config": {"message": "{{input.msg}}", "level": "INFO", "tag": "crud"},
                                      "maxRetries": 0,
                                      "requireApproval": false
                                    }
                                  ]
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value("CRUD Smoke Workflow"))
                .andReturn().getResponse().getContentAsString();
        String wfId = objectMapper.readTree(created).path("id").asText();

        mockMvc.perform(post("/api/v1/workflows/" + wfId + "/duplicate")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value("CRUD Smoke Workflow (Copy)"));

        String execRes = mockMvc.perform(post("/api/v1/workflows/" + wfId + "/run")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"input\":{\"msg\":\"run-1\"},\"async\":false}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("COMPLETED"))
                .andReturn().getResponse().getContentAsString();
        String execId = objectMapper.readTree(execRes).path("id").asText();

        mockMvc.perform(post("/api/v1/executions/" + execId + "/rerun")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("COMPLETED"));
    }
}
