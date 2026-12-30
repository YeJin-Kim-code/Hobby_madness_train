export type AiProviderErrorCode =
    | "AI_DISABLED"
    | "AI_UNAVAILABLE"
    | "AI_TIMEOUT"
    | "AI_PROVIDER_ERROR"
    | "AI_RESPONSE_FORMAT_INVALID"
    | "AI_CANCELLED";

const safeMessages: Readonly<
    Record<AiProviderErrorCode, string>
> = Object.freeze({
    AI_DISABLED:
        "AI feature is disabled.",

    AI_UNAVAILABLE:
        "AI service is unavailable.",

    AI_TIMEOUT:
        "AI request timed out.",

    AI_PROVIDER_ERROR:
        "AI provider request failed.",

    AI_RESPONSE_FORMAT_INVALID:
        "AI provider response is invalid.",

    AI_CANCELLED:
        "AI request was cancelled.",
});

export class AiProviderError extends Error {
    public readonly code: AiProviderErrorCode;

    constructor(code: AiProviderErrorCode) {
        super(safeMessages[code]);

        this.name = "AiProviderError";
        this.code = code;
    }
}