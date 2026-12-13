import Groq from "groq-sdk";

import { AiProviderError } from "./ai-provider.error";

export function mapGroqError(
    error: unknown,
): AiProviderError {
    if (error instanceof AiProviderError) {
        return error;
    }

    if (error instanceof Groq.APIConnectionTimeoutError) {
        return new AiProviderError("AI_TIMEOUT");
    }

    if (error instanceof Groq.APIUserAbortError) {
        return new AiProviderError("AI_CANCELLED");
    }

    if (error instanceof Groq.APIError) {
        if (
            error.status === 401 ||
            error.status === 403
        ) {
            return new AiProviderError("AI_UNAVAILABLE");
        }

        if (error.status === 408 || error.status === 504) {
            return new AiProviderError("AI_TIMEOUT");
        }

        return new AiProviderError("AI_PROVIDER_ERROR");
    }

    return new AiProviderError("AI_PROVIDER_ERROR");
}