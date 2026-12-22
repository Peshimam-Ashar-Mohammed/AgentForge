package com.agentforge.engine;

import com.agentforge.config.AppProperties;
import com.agentforge.domain.AgentDefinition;
import com.agentforge.llm.LlmModels.*;
import com.agentforge.llm.LlmProviderRouter;
import com.agentforge.llm.MockLlmProvider;
import com.agentforge.llm.OpenAiCompatibleLlmProvider;
import com.agentforge.repository.ToolCallRecordRepository;
import com.agentforge.tool.ToolRegistry;
import com.agentforge.tool.impl.CalculatorTool;
import com.agentforge.tool.impl.WorkflowLogTool;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;

class AgentExecutorBoundsTest {

    @Test
    void agentStopsWhenMaxStepsReached() {
        ToolRegistry registry = new ToolRegistry(List.of(new CalculatorTool(), new WorkflowLogTool()));
        AtomicInteger callIdx = new AtomicInteger(1);
        LlmProvider endless = new LlmProvider() {
            @Override public String name() { return "endless"; }
            @Override public boolean isAvailable() { return true; }
            @Override public String activeModel() { return "endless-1"; }
            @Override public LlmResponse complete(LlmRequest req) {
                int i = callIdx.getAndIncrement();
                return new LlmResponse(name(), activeModel(), "Step " + i,
                        new LlmToolCall("calculator", Map.of("expression", i + " + 1")),
                        50, 20, 70, false);
            }
        };

        LlmProviderRouter router = fixedRouter(endless);
        AgentExecutor executor = new AgentExecutor(registry, router, mock(ToolCallRecordRepository.class), new ObjectMapper());
        AgentDefinition agent = baseAgent();
        agent.setMaxSteps(3);

        AgentExecutor.AgentRunResult res = executor.run("unit-1", "s1", agent, "Keep calculating", Map.of(), () -> false);
        assertFalse(res.success());
        assertEquals("MAX_STEPS_REACHED", res.stopReason());
        assertEquals(3, res.iterations());
    }

    @Test
    void agentDetectsRepeatedIdenticalToolLoop() {
        ToolRegistry registry = new ToolRegistry(List.of(new CalculatorTool()));
        LlmProvider looper = new LlmProvider() {
            @Override public String name() { return "looper"; }
            @Override public boolean isAvailable() { return true; }
            @Override public String activeModel() { return "loop-1"; }
            @Override public LlmResponse complete(LlmRequest req) {
                return new LlmResponse(name(), activeModel(), "Repeat",
                        new LlmToolCall("calculator", Map.of("expression", "2 + 2")),
                        30, 10, 40, false);
            }
        };

        AgentExecutor executor = new AgentExecutor(registry, fixedRouter(looper), mock(ToolCallRecordRepository.class), new ObjectMapper());
        AgentExecutor.AgentRunResult res = executor.run("unit-2", "s1", baseAgent(), "Loop test", Map.of(), () -> false);
        assertFalse(res.success());
        assertEquals("LOOP_DETECTED", res.stopReason());
        assertEquals(2, res.iterations());
    }

    @Test
    void agentEnforcesTokenBudgetAndCancellation() {
        ToolRegistry registry = new ToolRegistry(List.of(new CalculatorTool()));
        LlmProvider pricey = new LlmProvider() {
            @Override public String name() { return "pricey"; }
            @Override public boolean isAvailable() { return true; }
            @Override public String activeModel() { return "pricey-1"; }
            @Override public LlmResponse complete(LlmRequest req) {
                return new LlmResponse(name(), activeModel(), "Expensive output", null, 300, 300, 600, true);
            }
        };

        AgentExecutor executor = new AgentExecutor(registry, fixedRouter(pricey), mock(ToolCallRecordRepository.class), new ObjectMapper());
        AgentDefinition agent = baseAgent();
        agent.setTokenBudget(250);

        AgentExecutor.AgentRunResult budgetRes = executor.run("unit-3", "s1", agent, "Too big", Map.of(), () -> false);
        assertFalse(budgetRes.success());
        assertEquals("TOKEN_BUDGET_EXCEEDED", budgetRes.stopReason());

        AgentExecutor.AgentRunResult cancelRes = executor.run("unit-4", "s1", baseAgent(), "Cancel me", Map.of(), () -> true);
        assertFalse(cancelRes.success());
        assertEquals("CANCELLED", cancelRes.stopReason());
    }

    private AgentDefinition baseAgent() {
        AgentDefinition a = new AgentDefinition();
        a.setName("Test Agent");
        a.setSystemPrompt("Test");
        a.setMaxSteps(5);
        a.setMaxDurationSeconds(30);
        a.setMaxRetries(1);
        a.setTokenBudget(4000);
        a.setAllowedToolsJson("[\"calculator\",\"workflow_log\"]");
        return a;
    }

    private LlmProviderRouter fixedRouter(LlmProvider provider) {
        AppProperties p = new AppProperties();
        ObjectMapper om = new ObjectMapper();
        return new LlmProviderRouter(p, new MockLlmProvider(om), new OpenAiCompatibleLlmProvider(p, om)) {
            @Override
            public LlmProvider resolve() {
                return provider;
            }
        };
    }
}
