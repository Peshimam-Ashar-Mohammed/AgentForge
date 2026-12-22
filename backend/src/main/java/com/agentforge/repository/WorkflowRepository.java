package com.agentforge.repository;

import com.agentforge.domain.Workflow;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;
import java.util.Optional;

public interface WorkflowRepository extends JpaRepository<Workflow, String> {
    List<Workflow> findAllByOrderByUpdatedAtDesc();
    Optional<Workflow> findFirstByDemoTrueOrderByCreatedAtAsc();
}
