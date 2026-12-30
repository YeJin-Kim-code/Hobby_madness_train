import api from "./client";

import type {
    HobbyAnalysisResponse,
} from "./aiTypes";

import {
    AiResponseValidationError,
    validateHobbyAnalysisResponse,
    validatePostSummary,
} from "./aiResponseValidator";

export {
    AI_HOBBY_TYPES,
} from "./aiTypes";

export type {
    AiHobbyType,
    HobbyAnalysisStats,
    HobbyAnalysisData,
    HobbyAnalysisResponse,
} from "./aiTypes";

export const analyzeHobby = async (
    signal?: AbortSignal,
): Promise<HobbyAnalysisResponse> => {
    const response = await api.post<unknown>(
        "/ai/me/hobby-analysis",
        {},
        {
            timeout: 90000,
            ...(signal ? { signal } : {}),
        },
    );

    return validateHobbyAnalysisResponse(
        response.data,
    );
};

export const summarizePost = async (
    postId: number,
    signal?: AbortSignal,
): Promise<string> => {
    if (
        !Number.isSafeInteger(postId) ||
        postId < 1 ||
        postId > 2147483647
    ) {
        throw new RangeError(
            "Invalid post ID.",
        );
    }

    const response = await api.post<unknown>(
        `/ai/posts/${postId}/summary`,
        {},
        {
            timeout: 90000,
            ...(signal ? { signal } : {}),
        },
    );

    const envelope = response.data;

    if (
        typeof envelope !== "object" ||
        envelope === null ||
        !("message" in envelope) ||
        typeof envelope.message !== "string" ||
        !("data" in envelope)
    ) {
        throw new AiResponseValidationError();
    }

    const data = envelope.data;

    if (
        typeof data !== "object" ||
        data === null ||
        !("summary" in data)
    ) {
        throw new AiResponseValidationError();
    }

    return validatePostSummary(data.summary);
};
