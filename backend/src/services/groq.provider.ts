import { getAiClient } from "../config/ai-client";

import { AiProviderError } from "./ai-provider.error";
import { mapGroqError } from "./groq-error.mapper";

import type {
    AiProvider,
    AiProviderRequest,
    AiProviderResponse,
    AiFinishReason,
    AiTokenUsage,
} from "./ai-provider.types";

export class GroqProvider implements AiProvider {
    constructor(
        private readonly resolveClient: typeof getAiClient = getAiClient,
    ) {}

    async generate(
        request: AiProviderRequest,
    ): Promise<AiProviderResponse> {
        try {
            if (request.signal?.aborted) {
                throw new AiProviderError("AI_CANCELLED");
            }

            const settings = this.resolveClient();

            if (!settings.available) {
                throw new AiProviderError(
                    settings.reason === "DISABLED"
                        ? "AI_DISABLED"
                        : "AI_UNAVAILABLE",
                );
            }

            const { client, config } = settings;

            const isSummary =
                request.operation === "POST_SUMMARY";

            const completion =
                await client.chat.completions.create(
                    {
                        model: config.model,

                        messages: [
                            {
                                role: "system",
                                content: request.systemPrompt,
                            },
                            {
                                role: "user",
                                content: request.userPrompt,
                            },
                        ],

                        temperature: isSummary
                            ? config.summaryTemperature
                            : config.analysisTemperature,

                        max_completion_tokens: isSummary
                            ? config.summaryMaxTokens
                            : config.analysisMaxTokens,

                        response_format:
                            request.responseFormat === "json"
                                ? { type: "json_object" }
                                : { type: "text" },

                        stream: false,
                    },
                    request.signal
                        ? { signal: request.signal }
                        : {},
                );

            if (request.signal?.aborted) {
                throw new AiProviderError("AI_CANCELLED");
            }

            const choice = completion.choices[0];

            const finishReason: AiFinishReason =
                choice?.finish_reason === "stop"
                    ? "stop"
                    : choice?.finish_reason === "length"
                        ? "length"
                        : "other";

            const content = choice?.message?.content ?? "";

            const usage: AiTokenUsage | undefined =
                completion.usage
                    ? {
                        inputTokens:
                            completion.usage.prompt_tokens,
                        outputTokens:
                            completion.usage.completion_tokens,
                        totalTokens:
                            completion.usage.total_tokens,
                    }
                    : undefined;

            return {
                content,
                finishReason,
                ...(usage ? { usage } : {}),
            };
        } catch (error: unknown) {
            throw mapGroqError(error);
        }
    }
}