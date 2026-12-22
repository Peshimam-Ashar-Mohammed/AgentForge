package com.agentforge.web;

import com.agentforge.domain.*;
import com.agentforge.repository.*;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.util.*;

@RestController
@RequestMapping("/api/v1/executions")
public class ExecutionController {

    private final WorkflowExecutionRepository executionRepository;
    private final ExecutionStepRepository stepRepository;
    private final ToolCallRecordRepository toolCallRepository;
    private final ApprovalRequestRepository approvalRepository;
    private final AuditLogRepository auditLogRepository;
    private final ObjectMapper objectMapper;

    public ExecutionController(WorkflowExecutionRepository executionRepository,
                               ExecutionStepRepository stepRepository,
                               ToolCallRecordRepository toolCallRepository,
                               ApprovalRequestRepository approvalRepository,
                               AuditLogRepository auditLogRepository,
                               ObjectMapper objectMapper) {
        this.executionRepository = executionRepository;
        this.stepRepository = stepRepository;
        this.toolCallRepository = toolCallRepository;
        this.approvalRepository = approvalRepository;
        this.auditLogRepository = auditLogRepository;
        this.objectMapper = objectMapper;
    }

    @GetMapping
    public List<WorkflowExecution> list(@RequestParam(required = false) String status,
                                        @RequestParam(required = false) String workflowId) {
        if (workflowId != null && !workflowId.isBlank()) {
            return executionRepository.findByWorkflowIdOrderByStartedAtDesc(workflowId);
        }
        if (status != null && !status.isBlank()) {
            return executionRepository.findByStatusOrderByStartedAtDesc(Enums.ExecutionStatus.valueOf(status.trim().toUpperCase()));
        }
        return executionRepository.findAllByOrderByStartedAtDesc();
    }

    @GetMapping("/{id}")
    public Map<String, Object> detail(@PathVariable String id) {
        WorkflowExecution exec = executionRepository.findById(id)
                .orElseThrow(() -> new IllegalArgumentException("Execution not found: " + id));
        List<ExecutionStep> steps = stepRepository.findByExecutionIdOrderByStepOrderAsc(id);
        List<ToolCallRecord> toolCalls = toolCallRepository.findByExecutionIdOrderByCreatedAtAsc(id);
        List<ApprovalRequest> approvals = approvalRepository.findByExecutionIdOrderByRequestedAtAsc(id);

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("execution", exec);
        result.put("input", parseJson(exec.getInputJson()));
        result.put("output", parseJson(exec.getOutputJson()));
        result.put("report", parseJson(exec.getReportJson()));
        result.put("steps", steps);
        result.put("toolCalls", toolCalls);
        result.put("approvals", approvals);
        return result;
    }

    @PostMapping("/{id}/cancel")
    public WorkflowExecution cancel(@PathVariable String id, Authentication auth) {
        String actor = auth == null ? "system" : auth.getName();
        WorkflowExecution exec = executionRepository.findById(id)
                .orElseThrow(() -> new IllegalArgumentException("Execution not found: " + id));
        if (exec.getStatus() == Enums.ExecutionStatus.COMPLETED
                || exec.getStatus() == Enums.ExecutionStatus.FAILED
                || exec.getStatus() == Enums.ExecutionStatus.CANCELLED) {
            return exec;
        }
        exec.setCancelRequested(true);
        if (exec.getStatus() == Enums.ExecutionStatus.PENDING
                || exec.getStatus() == Enums.ExecutionStatus.AWAITING_APPROVAL) {
            exec.setStatus(Enums.ExecutionStatus.CANCELLED);
            exec.setErrorMessage("Cancelled by " + actor);
            exec.setFinishedAt(java.time.Instant.now());
        }
        exec = executionRepository.save(exec);
        auditLogRepository.save(new AuditLog(actor, "EXECUTION_CANCEL_REQUESTED", "WORKFLOW_EXECUTION", id, "{}"));
        return exec;
    }

    private Object parseJson(String json) {
        if (json == null || json.isBlank()) return null;
        try {
            return objectMapper.readValue(json, new TypeReference<Object>() {});
        } catch (Exception e) {
            return json;
        }
    }
}
