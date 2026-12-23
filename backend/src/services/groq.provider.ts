import { getRequestLogger } from "../utils/request-context";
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
        let startedAt: bigint | undefined;

        const logResult = (
            outcome: "success" | "failure",
            errorCode?: string,
        ): void => {
            if (startedAt === undefined) return;

            const durationMs =
                Number(process.hrtime.bigint() - startedAt) /
                1_000_000;

            try {
                getRequestLogger()[
                    outcome === "success" ? "info" : "warn"
                ](
                    {
                        event: "ai.provider.completed",
                        provider: "groq",
                        operation:
                            request.operation === "POST_SUMMARY"
                                ? "POST_SUMMARY"
                                : request.operation === "HOBBY_ANALYSIS"
                                    ? "HOBBY_ANALYSIS"
                                    : "UNKNOWN",
                        outcome,
                        durationMs:
                            Math.round(durationMs * 1000) / 1000,
                        errorCode,
                    },
                    "AI provider request completed",
                );
            } catch {
                // Logging must not change provider behavior.
            }
        };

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

            startedAt = process.hrtime.bigint();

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

            logResult("success");

            return {
                content,
                finishReason,
                ...(usage ? { usage } : {}),
            };
        } catch (error: unknown) {
            const mappedError = mapGroqError(error);

            logResult("failure", mappedError.code);

            try {
                const code = mappedError.code;

                const classification =
                    code === "AI_TIMEOUT"
                        ? {
                            event: "ai.provider.timeout",
                            level: "warn" as const,
                        }
                        : code === "AI_UNAVAILABLE"
                            ? {
                                event: "ai.provider.unavailable",
                                level: "error" as const,
                            }
                            : code === "AI_PROVIDER_ERROR"
                                ? {
                                    event: "ai.provider.failed",
                                    level: "error" as const,
                                }
                                : code === "AI_CANCELLED"
                                    ? {
                                        event: "ai.provider.cancelled",
                                        level: "info" as const,
                                    }
                                    : undefined;

                if (classification) {
                    getRequestLogger()[classification.level](
                        {
                            event: classification.event,
                            provider: "groq",
                            operation:
                                request.operation === "POST_SUMMARY"
                                    ? "POST_SUMMARY"
                                    : request.operation === "HOBBY_ANALYSIS"
                                        ? "HOBBY_ANALYSIS"
                                        : "UNKNOWN",
                            errorCode: code,
                            providerAttempted:
                                startedAt !== undefined,
                            durationMs:
                                startedAt === undefined
                                    ? undefined
                                    : Math.round(
                                        Number(
                                            process.hrtime.bigint() -
                                            startedAt
                                        ) / 1000
                                    ) / 1000,
                        },
                        "AI provider failure classified",
                    );
                }
            } catch {
                // Logging must not change provider behavior.
            }

            throw mappedError;
        }
    }
}