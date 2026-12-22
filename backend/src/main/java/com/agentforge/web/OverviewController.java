package com.agentforge.web;

import com.agentforge.domain.Enums;
import com.agentforge.domain.WorkflowExecution;
import com.agentforge.llm.LlmProviderRouter;
import com.agentforge.repository.*;
import com.agentforge.tool.ToolRegistry;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/v1/overview")
public class OverviewController {

    private final WorkflowRepository workflowRepository;
    private final AgentDefinitionRepository agentRepository;
    private final WorkflowExecutionRepository executionRepository;
    private final ApprovalRequestRepository approvalRepository;
    private final ToolRegistry toolRegistry;
    private final LlmProviderRouter llmProviderRouter;

    public OverviewController(WorkflowRepository workflowRepository,
                              AgentDefinitionRepository agentRepository,
                              WorkflowExecutionRepository executionRepository,
                              ApprovalRequestRepository approvalRepository,
                              ToolRegistry toolRegistry,
                              LlmProviderRouter llmProviderRouter) {
        this.workflowRepository = workflowRepository;
        this.agentRepository = agentRepository;
        this.executionRepository = executionRepository;
        this.approvalRepository = approvalRepository;
        this.toolRegistry = toolRegistry;
        this.llmProviderRouter = llmProviderRouter;
    }

    @GetMapping
    public Map<String, Object> getOverview() {
        List<WorkflowExecution> allExecs = executionRepository.findAllByOrderByStartedAtDesc();
        long completed = allExecs.stream().filter(e -> e.getStatus() == Enums.ExecutionStatus.COMPLETED
                || e.getStatus() == Enums.ExecutionStatus.COMPLETED_MOCK).count();
        long failed = allExecs.stream().filter(e -> e.getStatus() == Enums.ExecutionStatus.FAILED).count();
        long running = allExecs.stream().filter(e -> e.getStatus() == Enums.ExecutionStatus.RUNNING).count();
        long totalTokens = allExecs.stream().mapToLong(WorkflowExecution::getTotalTokens).sum();
        double avgDurationMs = allExecs.stream()
                .filter(e -> e.getFinishedAt() != null)
                .mapToLong(WorkflowExecution::getTotalDurationMs)
                .average().orElse(0);

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("workflowCount", workflowRepository.count());
        result.put("agentCount", agentRepository.count());
        result.put("toolCount", toolRegistry.listDefinitions().size());
        result.put("executionCount", allExecs.size());
        result.put("completedExecutions", completed);
        result.put("failedExecutions", failed);
        result.put("runningExecutions", running);
        result.put("pendingApprovals", approvalRepository.countByStatus(Enums.ApprovalStatus.PENDING));
        result.put("totalTokensUsed", totalTokens);
        result.put("avgDurationMs", Math.round(avgDurationMs));
        result.put("activeLlmProvider", activeProviderName());
        result.put("activeLlmModel", activeProviderModel());
        result.put("mockMode", llmProviderRouter.isMockActive());
        result.put("demoWorkflowId", workflowRepository.findFirstByDemoTrueOrderByCreatedAtAsc()
                .map(w -> w.getId()).orElse(null));
        result.put("recentExecutions", allExecs.stream().limit(8).toList());
        return result;
    }

    private String activeProviderName() {
        try { return llmProviderRouter.resolve().name(); } catch (Exception e) { return "misconfigured"; }
    }

    private String activeProviderModel() {
        try { return llmProviderRouter.resolve().activeModel(); } catch (Exception e) { return e.getMessage(); }
    }
}
