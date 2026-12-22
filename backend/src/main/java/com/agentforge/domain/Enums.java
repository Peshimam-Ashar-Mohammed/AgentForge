package com.agentforge.domain;

public final class Enums {
    private Enums() {}

    public enum UserRole {
        ADMIN, OPERATOR, VIEWER
    }

    public enum WorkflowStatus {
        DRAFT, ACTIVE, ARCHIVED
    }

    public enum TriggerType {
        MANUAL, WEBHOOK, SCHEDULE
    }

    public enum ExecutionStatus {
        PENDING, RUNNING, AWAITING_APPROVAL, COMPLETED, COMPLETED_MOCK, FAILED, CANCELLED
    }

    public enum StepStatus {
        PENDING, RUNNING, AWAITING_APPROVAL, COMPLETED, FAILED, SKIPPED, CANCELLED
    }

    public enum StepType {
        TOOL_CALL, AGENT_TASK, LLM_PROMPT, HUMAN_APPROVAL, REPORT_GENERATOR, CONDITION
    }

    public enum ApprovalStatus {
        PENDING, APPROVED, REJECTED
    }

    public enum ToolCallStatus {
        SUCCESS, ERROR
    }
}
