package com.agentforge.web;

import com.agentforge.domain.ApprovalRequest;
import com.agentforge.domain.Enums;
import com.agentforge.domain.WorkflowExecution;
import com.agentforge.engine.WorkflowExecutionEngine;
import com.agentforge.repository.ApprovalRequestRepository;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.time.Instant;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/v1/approvals")
public class ApprovalController {

    public record DecisionRequest(boolean approved, String note) {}

    private final ApprovalRequestRepository approvalRepository;
    private final WorkflowExecutionEngine executionEngine;

    public ApprovalController(ApprovalRequestRepository approvalRepository,
                              WorkflowExecutionEngine executionEngine) {
        this.approvalRepository = approvalRepository;
        this.executionEngine = executionEngine;
    }

    @GetMapping
    public List<ApprovalRequest> list(@RequestParam(required = false) String status) {
        if (status != null && !status.isBlank()) {
            return approvalRepository.findByStatusOrderByRequestedAtDesc(Enums.ApprovalStatus.valueOf(status.trim().toUpperCase()));
        }
        return approvalRepository.findAllByOrderByRequestedAtDesc();
    }

    @PostMapping("/{id}/decide")
    @PreAuthorize("hasAnyRole('ADMIN','OPERATOR')")
    public Map<String, Object> decide(@PathVariable String id,
                                      @RequestBody DecisionRequest req,
                                      Authentication auth) {
        String actor = auth == null ? "system" : auth.getName();
        ApprovalRequest approval = approvalRepository.findById(id)
                .orElseThrow(() -> new IllegalArgumentException("Approval request not found: " + id));
        if (approval.getStatus() != Enums.ApprovalStatus.PENDING) {
            throw new IllegalStateException("Approval request has already been decided.");
        }
        approval.setStatus(req.approved() ? Enums.ApprovalStatus.APPROVED : Enums.ApprovalStatus.REJECTED);
        approval.setDecidedBy(actor);
        approval.setDecisionNote(req.note());
        approval.setDecidedAt(Instant.now());
        approvalRepository.save(approval);

        WorkflowExecution updated = executionEngine.resumeAfterApproval(
                approval.getExecutionId(), req.approved(), actor, req.note());

        return Map.of("approval", approval, "execution", updated);
    }
}
