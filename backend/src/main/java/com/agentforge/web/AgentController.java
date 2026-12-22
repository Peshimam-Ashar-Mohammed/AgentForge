package com.agentforge.web;

import com.agentforge.domain.AgentDefinition;
import com.agentforge.domain.AuditLog;
import com.agentforge.repository.AgentDefinitionRepository;
import com.agentforge.repository.AuditLogRepository;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.time.Instant;
import java.util.*;

@RestController
@RequestMapping("/api/v1/agents")
public class AgentController {

    public record AgentPayload(
            @NotBlank @Size(max = 120) String name,
            @Size(max = 500) String description,
            @NotBlank String systemPrompt,
            String modelName,
            @Min(1) @Max(20) Integer maxSteps,
            @Min(5) @Max(600) Integer maxDurationSeconds,
            @Min(0) @Max(5) Integer maxRetries,
            @Min(100) @Max(50000) Integer tokenBudget,
            List<String> allowedTools,
            Boolean active
    ) {}

    private final AgentDefinitionRepository agentRepository;
    private final AuditLogRepository auditLogRepository;
    private final ObjectMapper objectMapper;

    public AgentController(AgentDefinitionRepository agentRepository,
                           AuditLogRepository auditLogRepository,
                           ObjectMapper objectMapper) {
        this.agentRepository = agentRepository;
        this.auditLogRepository = auditLogRepository;
        this.objectMapper = objectMapper;
    }

    @GetMapping
    public List<Map<String, Object>> list() {
        return agentRepository.findAllByOrderByUpdatedAtDesc().stream().map(this::toDto).toList();
    }

    @PostMapping
    @PreAuthorize("hasAnyRole('ADMIN','OPERATOR')")
    public Map<String, Object> create(@Valid @RequestBody AgentPayload payload, Authentication auth) {
        if (agentRepository.existsByNameIgnoreCase(payload.name().trim())) {
            throw new IllegalStateException("An agent with name '" + payload.name() + "' already exists");
        }
        String actor = auth == null ? "system" : auth.getName();
        AgentDefinition agent = new AgentDefinition();
        applyPayload(agent, payload);
        agent.setCreatedBy(actor);
        agent = agentRepository.save(agent);
        auditLogRepository.save(new AuditLog(actor, "AGENT_CREATED", "AGENT", agent.getId(),
                toJson(Map.of("name", agent.getName()))));
        return toDto(agent);
    }

    @PutMapping("/{id}")
    @PreAuthorize("hasAnyRole('ADMIN','OPERATOR')")
    public Map<String, Object> update(@PathVariable String id,
                                      @Valid @RequestBody AgentPayload payload,
                                      Authentication auth) {
        String actor = auth == null ? "system" : auth.getName();
        AgentDefinition agent = agentRepository.findById(id)
                .orElseThrow(() -> new IllegalArgumentException("Agent not found: " + id));
        applyPayload(agent, payload);
        agent.setUpdatedAt(Instant.now());
        agent = agentRepository.save(agent);
        auditLogRepository.save(new AuditLog(actor, "AGENT_UPDATED", "AGENT", agent.getId(),
                toJson(Map.of("name", agent.getName()))));
        return toDto(agent);
    }

    @DeleteMapping("/{id}")
    @PreAuthorize("hasAnyRole('ADMIN','OPERATOR')")
    public Map<String, Object> delete(@PathVariable String id, Authentication auth) {
        String actor = auth == null ? "system" : auth.getName();
        AgentDefinition agent = agentRepository.findById(id)
                .orElseThrow(() -> new IllegalArgumentException("Agent not found: " + id));
        agentRepository.delete(agent);
        auditLogRepository.save(new AuditLog(actor, "AGENT_DELETED", "AGENT", id,
                toJson(Map.of("name", agent.getName()))));
        return Map.of("deleted", true, "id", id);
    }

    private void applyPayload(AgentDefinition a, AgentPayload p) {
        a.setName(p.name().trim());
        a.setDescription(p.description());
        a.setSystemPrompt(p.systemPrompt());
        a.setModelName(p.modelName() == null || p.modelName().isBlank() ? "auto" : p.modelName().trim());
        a.setMaxSteps(p.maxSteps() == null ? 8 : p.maxSteps());
        a.setMaxDurationSeconds(p.maxDurationSeconds() == null ? 120 : p.maxDurationSeconds());
        a.setMaxRetries(p.maxRetries() == null ? 2 : p.maxRetries());
        a.setTokenBudget(p.tokenBudget() == null ? 8000 : p.tokenBudget());
        a.setAllowedToolsJson(toJson(p.allowedTools() == null ? List.of() : p.allowedTools()));
        a.setActive(p.active() == null || p.active());
    }

    private Map<String, Object> toDto(AgentDefinition a) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", a.getId());
        m.put("name", a.getName());
        m.put("description", a.getDescription());
        m.put("systemPrompt", a.getSystemPrompt());
        m.put("modelName", a.getModelName());
        m.put("maxSteps", a.getMaxSteps());
        m.put("maxDurationSeconds", a.getMaxDurationSeconds());
        m.put("maxRetries", a.getMaxRetries());
        m.put("tokenBudget", a.getTokenBudget());
        m.put("allowedTools", parseList(a.getAllowedToolsJson()));
        m.put("active", a.isActive());
        m.put("createdBy", a.getCreatedBy());
        m.put("createdAt", a.getCreatedAt());
        m.put("updatedAt", a.getUpdatedAt());
        return m;
    }

    private List<String> parseList(String json) {
        try {
            return objectMapper.readValue(json, new TypeReference<>() {});
        } catch (Exception e) {
            return List.of();
        }
    }

    private String toJson(Object obj) {
        try {
            return objectMapper.writeValueAsString(obj);
        } catch (Exception e) {
            return "[]";
        }
    }
}
