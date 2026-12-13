import {
    AI_OUTPUT_LIMITS,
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
    /(?:^|\n)[ \t]*(?:`{3,}|~{3,})/;

function invalidResponse(): never {
    throw new AiProviderError(
        "AI_RESPONSE_FORMAT_INVALID",
    );
}

export function validateAiSummaryResponse(
    response: AiProviderResponse,
): string {
    if (response.finishReason !== "stop") {
        invalidResponse();
    }

    if (typeof response.content !== "string") {
        invalidResponse();
    }

    if (
        INVALID_CONTROL_CHARACTERS.test(
            response.content,
        )
    ) {
        invalidResponse();
    }

    const summary = response.content
        .replace(/\r\n?/g, "\n")
        .trim();

    if (!summary) {
        invalidResponse();
    }

    if (
        countAiCharacters(summary) >
        AI_OUTPUT_LIMITS.summaryMaxChars
    ) {
        invalidResponse();
    }

    const lineCount =
        summary.split(/\n|\u2028|\u2029/).length;

    if (
        lineCount >
        AI_OUTPUT_LIMITS.summaryMaxLines
    ) {
        invalidResponse();
    }

    if (
        HTML_TAG_PATTERN.test(summary) ||
        CODE_FENCE_PATTERN.test(summary)
    ) {
        invalidResponse();
    }

    return summary;
}