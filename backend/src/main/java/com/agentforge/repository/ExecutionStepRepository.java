package com.agentforge.repository;

import com.agentforge.domain.ExecutionStep;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;
import java.util.Optional;

public interface ExecutionStepRepository extends JpaRepository<ExecutionStep, String> {
    List<ExecutionStep> findByExecutionIdOrderByStepOrderAsc(String executionId);
    Optional<ExecutionStep> findByExecutionIdAndStepId(String executionId, String stepId);
}
