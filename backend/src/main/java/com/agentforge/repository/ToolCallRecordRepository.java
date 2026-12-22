package com.agentforge.repository;

import com.agentforge.domain.ToolCallRecord;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;

public interface ToolCallRecordRepository extends JpaRepository<ToolCallRecord, String> {
    List<ToolCallRecord> findByExecutionIdOrderByCreatedAtAsc(String executionId);
}
