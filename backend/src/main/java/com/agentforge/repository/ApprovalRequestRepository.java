package com.agentforge.repository;

import com.agentforge.domain.ApprovalRequest;
import com.agentforge.domain.Enums;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;

public interface ApprovalRequestRepository extends JpaRepository<ApprovalRequest, String> {
    List<ApprovalRequest> findAllByOrderByRequestedAtDesc();
    List<ApprovalRequest> findByStatusOrderByRequestedAtDesc(Enums.ApprovalStatus status);
    List<ApprovalRequest> findByExecutionIdOrderByRequestedAtAsc(String executionId);
    long countByStatus(Enums.ApprovalStatus status);
}
