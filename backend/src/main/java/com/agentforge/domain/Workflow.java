package com.agentforge.domain;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "workflow")
public class Workflow {

    @Id
    @Column(length = 36)
    private String id = UUID.randomUUID().toString();

    @Column(nullable = false, length = 160)
    private String name;

    @Column(length = 1000)
    private String description;

    @Enumerated(EnumType.STRING)
    @Column(name = "trigger_type", nullable = false, length = 32)
    private Enums.TriggerType triggerType = Enums.TriggerType.MANUAL;

    @Column(name = "trigger_config_json", nullable = false, columnDefinition = "TEXT")
    private String triggerConfigJson = "{}";

    @Column(name = "steps_json", nullable = false, columnDefinition = "TEXT")
    private String stepsJson = "[]";

    @Column(name = "default_input_json", columnDefinition = "TEXT")
    private String defaultInputJson = "{}";

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 32)
    private Enums.WorkflowStatus status = Enums.WorkflowStatus.DRAFT;

    @Column(nullable = false)
    private int version = 1;

    @Column(name = "is_demo", nullable = false)
    private boolean demo = false;

    @Column(name = "created_by", nullable = false, length = 120)
    private String createdBy = "system";

    @Column(name = "created_at", nullable = false)
    private Instant createdAt = Instant.now();

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt = Instant.now();

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }
    public String getName() { return name; }
    public void setName(String name) { this.name = name; }
    public String getDescription() { return description; }
    public void setDescription(String description) { this.description = description; }
    public Enums.TriggerType getTriggerType() { return triggerType; }
    public void setTriggerType(Enums.TriggerType triggerType) { this.triggerType = triggerType; }
    public String getTriggerConfigJson() { return triggerConfigJson; }
    public void setTriggerConfigJson(String triggerConfigJson) { this.triggerConfigJson = triggerConfigJson; }
    public String getStepsJson() { return stepsJson; }
    public void setStepsJson(String stepsJson) { this.stepsJson = stepsJson; }
    public String getDefaultInputJson() { return defaultInputJson; }
    public void setDefaultInputJson(String defaultInputJson) { this.defaultInputJson = defaultInputJson; }
    public Enums.WorkflowStatus getStatus() { return status; }
    public void setStatus(Enums.WorkflowStatus status) { this.status = status; }
    public int getVersion() { return version; }
    public void setVersion(int version) { this.version = version; }
    public boolean isDemo() { return demo; }
    public void setDemo(boolean demo) { this.demo = demo; }
    public String getCreatedBy() { return createdBy; }
    public void setCreatedBy(String createdBy) { this.createdBy = createdBy; }
    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(Instant updatedAt) { this.updatedAt = updatedAt; }
}
