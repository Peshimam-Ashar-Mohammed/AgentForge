package com.agentforge.repository;

import com.agentforge.domain.Enums;
import com.agentforge.domain.WorkflowExecution;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;

public interface WorkflowExecutionRepository extends JpaRepository<WorkflowExecution, String> {
    List<WorkflowExecution> findAllByOrderByStartedAtDesc();
    List<WorkflowExecution> findTop20ByOrderByStartedAtDesc();
    List<WorkflowExecution> findByWorkflowIdOrderByStartedAtDesc(String workflowId);
    List<WorkflowExecution> findByStatusOrderByStartedAtDesc(Enums.ExecutionStatus status);
    long countByStatus(Enums.ExecutionStatus status);
}
