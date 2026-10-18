package com.medflow.ai;

import com.anthropic.client.AnthropicClient;
import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import com.anthropic.core.JsonValue;
import com.anthropic.errors.AnthropicServiceException;
import com.anthropic.errors.RateLimitException;
import com.anthropic.models.beta.messages.BetaMessage;
import com.anthropic.models.beta.messages.MessageCreateParams;
import java.util.Optional;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/**
 * Thin wrapper over the Claude Messages API (official Anthropic Java SDK).
 * Enabled when ANTHROPIC_API_KEY (or ANTHROPIC_AUTH_TOKEN) is set; otherwise callers fall back to the built-in engine.
 */
@Service
public class ClaudeService {
    private static final Logger log = LoggerFactory.getLogger(ClaudeService.class);
    private final String model;
    private final AnthropicClient client;

    public ClaudeService(@Value("${medflow.ai.model:claude-opus-5-5}") String model) {
        this.model = model;
        boolean hasCredentials = notBlank(System.getenv("ANTHROPIC_API_KEY")) || notBlank(System.getenv("ANTHROPIC_AUTH_TOKEN"));
        AnthropicClient c = null;
        if (hasCredentials) {
            try {
                c = AnthropicOkHttpClient.fromEnv();
            } catch (RuntimeException e) {
                log.warn("Claude client could not be created: {}", e.getMessage());
            }
        }
        this.client = c;
    }

    private static boolean notBlank(String s) {
        return s != null && !s.isBlank();
    }

    public boolean enabled() {
        return client != null;
    }

    public String model() {
        return model;
    }

    /**
     * Single-turn drafting call. Returns empty when Claude is not configured, the request fails, or the model declines,
     * so callers always have a deterministic fallback.
     */
    public Optional<String> draft(String system, String prompt) {
        if (client == null) return Optional.empty();
        try {
            MessageCreateParams params = MessageCreateParams.builder()
                    .model(model)
                    .maxTokens(16000L)
                    .system(system)
                    .addUserMessage(prompt)
                    // Server-side fallback: if a safety classifier declines, the API retries on a suitable model.
                    .addBeta("server-side-fallback-2026-07-01")
                    .putAdditionalBodyProperty("fallbacks", JsonValue.from("default"))
                    .build();
            BetaMessage response = client.beta().messages().create(params);
            String stop = response.stopReason().map(Object::toString).orElse("");
            if (stop.toLowerCase().contains("refusal")) {
                log.info("Claude declined the drafting request");
                return Optional.empty();
            }
            String text = response.content().stream()
                    .flatMap(b -> b.text().stream())
                    .map(t -> t.text())
                    .collect(Collectors.joining("\n")).trim();
            return text.isEmpty() ? Optional.empty() : Optional.of(text);
        } catch (RateLimitException e) {
            log.warn("Claude rate limited: {}", e.getMessage());
        } catch (AnthropicServiceException e) {
            log.warn("Claude API error {}: {}", e.statusCode(), e.getMessage());
        } catch (RuntimeException e) {
            log.warn("Claude call failed: {}", e.getMessage());
        }
        return Optional.empty();
    }
}
