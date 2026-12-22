package com.agentforge.web;

import com.agentforge.domain.*;
import com.agentforge.engine.WorkflowExecutionEngine;
import com.agentforge.engine.WorkflowStepDef;
import com.agentforge.repository.AuditLogRepository;
import com.agentforge.repository.WorkflowRepository;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.time.Instant;
import java.util.*;

@RestController
@RequestMapping("/api/v1/workflows")
public class WorkflowController {

    public record WorkflowPayload(
            @NotBlank @Size(max = 160) String name,
            @Size(max = 1000) String description,
            String triggerType,
            Map<String, Object> triggerConfig,
            List<WorkflowStepDef> steps,
            Map<String, Object> defaultInput,
            String status
    ) {}

    public record RunWorkflowRequest(Map<String, Object> input, Boolean async) {}

    private final WorkflowRepository workflowRepository;
    private final AuditLogRepository auditLogRepository;
    private final WorkflowExecutionEngine executionEngine;
    private final ObjectMapper objectMapper;

    public WorkflowController(WorkflowRepository workflowRepository,
                              AuditLogRepository auditLogRepository,
                              WorkflowExecutionEngine executionEngine,
                              ObjectMapper objectMapper) {
        this.workflowRepository = workflowRepository;
        this.auditLogRepository = auditLogRepository;
        this.executionEngine = executionEngine;
        this.objectMapper = objectMapper;
    }

    @GetMapping
    public List<Map<String, Object>> list() {
        return workflowRepository.findAllByOrderByUpdatedAtDesc().stream().map(this::toDto).toList();
    }

    @GetMapping("/{id}")
    public Map<String, Object> get(@PathVariable String id) {
        Workflow wf = workflowRepository.findById(id)
                .orElseThrow(() -> new IllegalArgumentException("Workflow not found: " + id));
        return toDto(wf);
    }

    @PostMapping
    @PreAuthorize("hasAnyRole('ADMIN','OPERATOR')")
    public Map<String, Object> create(@Valid @RequestBody WorkflowPayload payload, Authentication auth) {
        String actor = auth == null ? "system" : auth.getName();
        Workflow wf = new Workflow();
        applyPayload(wf, payload);
        wf.setCreatedBy(actor);
        wf.setVersion(1);
        wf = workflowRepository.save(wf);
        auditLogRepository.save(new AuditLog(actor, "WORKFLOW_CREATED", "WORKFLOW", wf.getId(),
                toJson(Map.of("name", wf.getName()))));
        return toDto(wf);
    }

    @PutMapping("/{id}")
    @PreAuthorize("hasAnyRole('ADMIN','OPERATOR')")
    public Map<String, Object> update(@PathVariable String id,
                                      @Valid @RequestBody WorkflowPayload payload,
                                      Authentication auth) {
        String actor = auth == null ? "system" : auth.getName();
        Workflow wf = workflowRepository.findById(id)
                .orElseThrow(() -> new IllegalArgumentException("Workflow not found: " + id));
        applyPayload(wf, payload);
        wf.setVersion(wf.getVersion() + 1);
        wf.setUpdatedAt(Instant.now());
        wf = workflowRepository.save(wf);
        auditLogRepository.save(new AuditLog(actor, "WORKFLOW_UPDATED", "WORKFLOW", wf.getId(),
                toJson(Map.of("name", wf.getName(), "version", wf.getVersion()))));
        return toDto(wf);
    }

    @PostMapping("/{id}/duplicate")
    @PreAuthorize("hasAnyRole('ADMIN','OPERATOR')")
    public Map<String, Object> duplicate(@PathVariable String id, Authentication auth) {
        String actor = auth == null ? "system" : auth.getName();
        Workflow src = workflowRepository.findById(id)
                .orElseThrow(() -> new IllegalArgumentException("Workflow not found: " + id));
        Workflow copy = new Workflow();
        copy.setName(src.getName() + " (Copy)");
        copy.setDescription(src.getDescription());
        copy.setTriggerType(src.getTriggerType());
        copy.setTriggerConfigJson(src.getTriggerConfigJson());
        copy.setStepsJson(src.getStepsJson());
        copy.setDefaultInputJson(src.getDefaultInputJson());
        copy.setStatus(Enums.WorkflowStatus.DRAFT);
        copy.setDemo(false);
        copy.setVersion(1);
        copy.setCreatedBy(actor);
        copy = workflowRepository.save(copy);
        auditLogRepository.save(new AuditLog(actor, "WORKFLOW_DUPLICATED", "WORKFLOW", copy.getId(),
                toJson(Map.of("sourceId", id))));
        return toDto(copy);
    }

    @DeleteMapping("/{id}")
    @PreAuthorize("hasAnyRole('ADMIN','OPERATOR')")
    public Map<String, Object> delete(@PathVariable String id, Authentication auth) {
        String actor = auth == null ? "system" : auth.getName();
        Workflow wf = workflowRepository.findById(id)
                .orElseThrow(() -> new IllegalArgumentException("Workflow not found: " + id));
        workflowRepository.delete(wf);
        auditLogRepository.save(new AuditLog(actor, "WORKFLOW_DELETED", "WORKFLOW", id,
                toJson(Map.of("name", wf.getName()))));
        return Map.of("deleted", true, "id", id);
    }

    @PostMapping("/{id}/run")
    @PreAuthorize("hasAnyRole('ADMIN','OPERATOR')")
    public WorkflowExecution run(@PathVariable String id,
                                 @RequestBody(required = false) RunWorkflowRequest req,
                                 Authentication auth) {
        String actor = auth == null ? "system" : auth.getName();
        Workflow wf = workflowRepository.findById(id)
                .orElseThrow(() -> new IllegalArgumentException("Workflow not found: " + id));
        Map<String, Object> input = (req != null && req.input() != null && !req.input().isEmpty())
                ? req.input()
                : parseMap(wf.getDefaultInputJson());
        boolean async = req != null && Boolean.TRUE.equals(req.async());
        return executionEngine.startExecution(wf, input, actor, async);
    }

    private void applyPayload(Workflow wf, WorkflowPayload p) {
        wf.setName(p.name().trim());
        wf.setDescription(p.description());
        wf.setTriggerType(parseEnum(Enums.TriggerType.class, p.triggerType(), Enums.TriggerType.MANUAL));
        wf.setTriggerConfigJson(toJson(p.triggerConfig() == null ? Map.of() : p.triggerConfig()));
        wf.setStepsJson(toJson(p.steps() == null ? List.of() : p.steps()));
        wf.setDefaultInputJson(toJson(p.defaultInput() == null ? Map.of() : p.defaultInput()));
        wf.setStatus(parseEnum(Enums.WorkflowStatus.class, p.status(), Enums.WorkflowStatus.ACTIVE));
    }

    private Map<String, Object> toDto(Workflow wf) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", wf.getId());
        out.put("name", wf.getName());
        out.put("description", wf.getDescription());
        out.put("triggerType", wf.getTriggerType().name());
        out.put("triggerConfig", parseMap(wf.getTriggerConfigJson()));
        out.put("steps", parseSteps(wf.getStepsJson()));
        out.put("defaultInput", parseMap(wf.getDefaultInputJson()));
        out.put("status", wf.getStatus().name());
        out.put("version", wf.getVersion());
        out.put("demo", wf.isDemo());
        out.put("createdBy", wf.getCreatedBy());
        out.put("createdAt", wf.getCreatedAt());
        out.put("updatedAt", wf.getUpdatedAt());
        return out;
    }

    private List<WorkflowStepDef> parseSteps(String json) {
        try {
            return objectMapper.readValue(json, new TypeReference<>() {});
        } catch (Exception e) {
            return List.of();
        }
    }

    private Map<String, Object> parseMap(String json) {
        if (json == null || json.isBlank()) return Map.of();
        try {
            return objectMapper.readValue(json, new TypeReference<>() {});
        } catch (Exception e) {
            return Map.of();
        }
    }

    private String toJson(Object obj) {
        try {
            return objectMapper.writeValueAsString(obj);
        } catch (Exception e) {
            return "{}";
        }
    }

    private <E extends Enum<E>> E parseEnum(Class<E> cls, String raw, E fallback) {
        if (raw == null || raw.isBlank()) return fallback;
        try {
            return Enum.valueOf(cls, raw.trim().toUpperCase());
        } catch (Exception e) {
            return fallback;
        }
    }
}
