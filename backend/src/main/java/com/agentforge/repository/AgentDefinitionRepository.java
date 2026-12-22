package com.agentforge.repository;

import com.agentforge.domain.AgentDefinition;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;
import java.util.Optional;

public interface AgentDefinitionRepository extends JpaRepository<AgentDefinition, String> {
    Optional<AgentDefinition> findByNameIgnoreCase(String name);
    boolean existsByNameIgnoreCase(String name);
    List<AgentDefinition> findAllByOrderByUpdatedAtDesc();
}
