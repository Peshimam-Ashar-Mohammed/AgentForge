package com.agentforge.engine;

import com.agentforge.domain.Enums;

import java.util.Map;

public record WorkflowStepDef(
        String id,
        String name,
        Enums.StepType type,
        String toolName,
        String agentId,
        String prompt,
        Map<String, Object> config,
        int maxRetries,
        boolean requireApproval,
        String description,
        String condition,
        String nextStepOnTrue,
        String nextStepOnFalse
) {
    public WorkflowStepDef(
            String id,
            String name,
            Enums.StepType type,
            String toolName,
            String agentId,
            String prompt,
            Map<String, Object> config,
            int maxRetries,
            boolean requireApproval,
            String description
    ) {
        this(id, name, type, toolName, agentId, prompt, config, maxRetries, requireApproval, description, null, null, null);
    }

    public int effectiveMaxRetries() {
        return Math.max(0, Math.min(5, maxRetries));
    }

    public Map<String, Object> safeConfig() {
        return config == null ? Map.of() : config;
    }
}
