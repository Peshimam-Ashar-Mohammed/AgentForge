CREATE TABLE app_user (
    id VARCHAR(36) PRIMARY KEY,
    email VARCHAR(255) NOT NULL UNIQUE,
    display_name VARCHAR(120) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(32) NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL
);

CREATE TABLE agent_definition (
    id VARCHAR(36) PRIMARY KEY,
    name VARCHAR(120) NOT NULL UNIQUE,
    description VARCHAR(500),
    system_prompt TEXT NOT NULL,
    model_name VARCHAR(120) NOT NULL,
    max_steps INT NOT NULL DEFAULT 8,
    max_duration_seconds INT NOT NULL DEFAULT 120,
    max_retries INT NOT NULL DEFAULT 2,
    token_budget INT NOT NULL DEFAULT 8000,
    allowed_tools_json TEXT NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by VARCHAR(120) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL
);

CREATE TABLE workflow (
    id VARCHAR(36) PRIMARY KEY,
    name VARCHAR(160) NOT NULL,
    description VARCHAR(1000),
    trigger_type VARCHAR(32) NOT NULL,
    trigger_config_json TEXT NOT NULL,
    steps_json TEXT NOT NULL,
    default_input_json TEXT,
    status VARCHAR(32) NOT NULL,
    version INT NOT NULL DEFAULT 1,
    is_demo BOOLEAN NOT NULL DEFAULT FALSE,
    created_by VARCHAR(120) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL
);

CREATE TABLE workflow_execution (
    id VARCHAR(36) PRIMARY KEY,
    workflow_id VARCHAR(36) NOT NULL,
    workflow_name VARCHAR(160) NOT NULL,
    status VARCHAR(32) NOT NULL,
    current_step_index INT NOT NULL DEFAULT 0,
    current_step_id VARCHAR(100),
    input_json TEXT,
    output_json TEXT,
    report_json TEXT,
    error_message TEXT,
    total_tokens INT NOT NULL DEFAULT 0,
    total_duration_ms BIGINT NOT NULL DEFAULT 0,
    cancel_requested BOOLEAN NOT NULL DEFAULT FALSE,
    triggered_by VARCHAR(120) NOT NULL,
    llm_provider VARCHAR(64),
    started_at TIMESTAMP WITH TIME ZONE NOT NULL,
    finished_at TIMESTAMP WITH TIME ZONE
);

CREATE INDEX idx_execution_workflow_id ON workflow_execution(workflow_id);
CREATE INDEX idx_execution_status ON workflow_execution(status);
CREATE INDEX idx_execution_started_at ON workflow_execution(started_at);

CREATE TABLE execution_step (
    id VARCHAR(36) PRIMARY KEY,
    execution_id VARCHAR(36) NOT NULL,
    step_id VARCHAR(100) NOT NULL,
    step_name VARCHAR(160) NOT NULL,
    step_type VARCHAR(40) NOT NULL,
    step_order INT NOT NULL,
    status VARCHAR(32) NOT NULL,
    input_json TEXT,
    output_json TEXT,
    error_message TEXT,
    attempt_count INT NOT NULL DEFAULT 0,
    max_retries INT NOT NULL DEFAULT 1,
    duration_ms BIGINT NOT NULL DEFAULT 0,
    tokens_used INT NOT NULL DEFAULT 0,
    started_at TIMESTAMP WITH TIME ZONE,
    finished_at TIMESTAMP WITH TIME ZONE,
    CONSTRAINT fk_exec_step_execution FOREIGN KEY (execution_id) REFERENCES workflow_execution(id) ON DELETE CASCADE
);

CREATE INDEX idx_exec_step_execution_id ON execution_step(execution_id);

CREATE TABLE tool_call_record (
    id VARCHAR(36) PRIMARY KEY,
    execution_id VARCHAR(36) NOT NULL,
    step_id VARCHAR(100) NOT NULL,
    tool_name VARCHAR(80) NOT NULL,
    arguments_json TEXT,
    result_json TEXT,
    status VARCHAR(32) NOT NULL,
    error_message TEXT,
    duration_ms BIGINT NOT NULL DEFAULT 0,
    iteration INT NOT NULL DEFAULT 1,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    CONSTRAINT fk_tool_call_execution FOREIGN KEY (execution_id) REFERENCES workflow_execution(id) ON DELETE CASCADE
);

CREATE INDEX idx_tool_call_execution_id ON tool_call_record(execution_id);

CREATE TABLE approval_request (
    id VARCHAR(36) PRIMARY KEY,
    execution_id VARCHAR(36) NOT NULL,
    step_id VARCHAR(100) NOT NULL,
    step_name VARCHAR(160) NOT NULL,
    action_summary VARCHAR(500) NOT NULL,
    payload_json TEXT,
    status VARCHAR(32) NOT NULL,
    requested_by VARCHAR(120) NOT NULL,
    decided_by VARCHAR(120),
    decision_note VARCHAR(500),
    requested_at TIMESTAMP WITH TIME ZONE NOT NULL,
    decided_at TIMESTAMP WITH TIME ZONE,
    CONSTRAINT fk_approval_execution FOREIGN KEY (execution_id) REFERENCES workflow_execution(id) ON DELETE CASCADE
);

CREATE INDEX idx_approval_status ON approval_request(status);
CREATE INDEX idx_approval_execution_id ON approval_request(execution_id);

CREATE TABLE audit_log (
    id VARCHAR(36) PRIMARY KEY,
    actor VARCHAR(120) NOT NULL,
    action VARCHAR(80) NOT NULL,
    resource_type VARCHAR(60) NOT NULL,
    resource_id VARCHAR(80),
    details_json TEXT,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL
);

CREATE INDEX idx_audit_created_at ON audit_log(created_at);
