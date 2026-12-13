export type AiOperation =
    | "POST_SUMMARY"
    | "HOBBY_ANALYSIS";

export type AiResponseFormat =
    | "text"
    | "json";

export interface AiProviderRequest {
    readonly operation: AiOperation;
    readonly systemPrompt: string;
    readonly userPrompt: string;
    readonly responseFormat: AiResponseFormat;
    readonly signal?: AbortSignal;
}

export interface AiTokenUsage {
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly totalTokens: number;
}

export type AiFinishReason =
    | "stop"
    | "length"
    | "other";

export interface AiProviderResponse {
    readonly content: string;
    readonly finishReason: AiFinishReason;
    readonly usage?: AiTokenUsage;
}

export interface AiProvider {
    generate(
        request: AiProviderRequest,
    ): Promise<AiProviderResponse>;
}