import { z } from "zod";

import {
    AI_HOBBY_TYPES,
    AI_OUTPUT_LIMITS,
    type AiHobbyType,
} from "../config/ai-policy.config";

import {
    countAiCharacters,
} from "../utils/ai-text.util";

import {
    AiProviderError,
} from "./ai-provider.error";

import type {
    AiProviderResponse,
} from "./ai-provider.types";

const INVALID_CONTROL_CHARACTERS =
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;

const HTML_TAG_PATTERN =
    /<\/?[a-z][^>]*>|<!--[\s\S]*?-->/i;

const CODE_FENCE_PATTERN =
    /(?:^|[\n\u2028\u2029])[ \t]*(?:`{3,}|~{3,})/;

const analysisResponseSchema = z.strictObject({
    type: z.enum(AI_HOBBY_TYPES),

    description: z.string(),
});

export interface AiAnalysisResult {
    readonly type: AiHobbyType;
    readonly description: string;
}

function invalidResponse(): never {
    throw new AiProviderError(
        "AI_RESPONSE_FORMAT_INVALID",
    );
}

export function validateAiAnalysisResponse(
    response: AiProviderResponse,
): AiAnalysisResult {
    if (response.finishReason !== "stop") {
        invalidResponse();
    }

    if (typeof response.content !== "string") {
        invalidResponse();
    }

    const rawContent = response.content.trim();

    if (!rawContent) {
        invalidResponse();
    }

    let parsed: unknown;

    try {
        parsed = JSON.parse(rawContent);
    } catch {
        invalidResponse();
    }

    const validated =
        analysisResponseSchema.safeParse(parsed);

    if (!validated.success) {
        invalidResponse();
    }

    const rawDescription =
        validated.data.description;

    if (
        INVALID_CONTROL_CHARACTERS.test(
            rawDescription,
        )
    ) {
        invalidResponse();
    }

    const description = rawDescription
        .replace(/\r\n?/g, "\n")
        .trim();

    if (!description) {
        invalidResponse();
    }

    if (
        countAiCharacters(description) >
        AI_OUTPUT_LIMITS.analysisDescriptionMaxChars
    ) {
        invalidResponse();
    }

    if (
        HTML_TAG_PATTERN.test(description) ||
        CODE_FENCE_PATTERN.test(description)
    ) {
        invalidResponse();
    }

    return Object.freeze({
        type: validated.data.type,
        description,
    });
}