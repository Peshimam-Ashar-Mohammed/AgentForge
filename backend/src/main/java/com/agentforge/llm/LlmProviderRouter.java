package com.agentforge.llm;

import com.agentforge.config.AppProperties;
import com.agentforge.llm.LlmModels.LlmProvider;
import org.springframework.stereotype.Component;

@Component
public class LlmProviderRouter {

    private final AppProperties properties;
    private final MockLlmProvider mockProvider;
    private final OpenAiCompatibleLlmProvider openAiProvider;

    public LlmProviderRouter(AppProperties properties,
                             MockLlmProvider mockProvider,
                             OpenAiCompatibleLlmProvider openAiProvider) {
        this.properties = properties;
        this.mockProvider = mockProvider;
        this.openAiProvider = openAiProvider;
    }

    public LlmProvider resolve() {
        String configured = properties.getLlm().getProvider() == null
                ? "auto"
                : properties.getLlm().getProvider().trim().toLowerCase();

        return switch (configured) {
            case "mock" -> mockProvider;
            case "openai", "openai-compatible" -> {
                if (!openAiProvider.isAvailable()) {
                    throw new IllegalStateException(
                            "AGENTFORGE_LLM_PROVIDER is set to '" + configured
                                    + "', but AGENTFORGE_LLM_API_KEY is not configured. Refusing to silently fall back to mock.");
                }
                yield openAiProvider;
            }
            default -> openAiProvider.isAvailable() ? openAiProvider : mockProvider;
        };
    }

    public boolean isMockActive() {
        try {
            return "mock".equalsIgnoreCase(resolve().name());
        } catch (IllegalStateException e) {
            return false;
        }
    }
}
