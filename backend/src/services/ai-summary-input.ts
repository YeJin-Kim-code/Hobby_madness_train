import {
    AI_INPUT_LIMITS,
} from "../config/ai-policy.config";

import {
    normalizeAiText,
    truncateAiText,
} from "../utils/ai-text.util";

import {
    maskAiPersonalInformation,
} from "../utils/ai-privacy.util";

export interface AiSummarySource {
    readonly title: string;
    readonly content: string;
}

export interface AiSummaryInput {
    readonly title: string;
    readonly content: string;
}

function prepareSummaryField(
    value: string,
    maxChars: number,
): string {
    const normalized = normalizeAiText(value);

    const masked =
        maskAiPersonalInformation(normalized);

    return truncateAiText(
        masked,
        maxChars,
    ).trimEnd();
}

export function buildAiSummaryInput(
    source: AiSummarySource,
): AiSummaryInput {
    return Object.freeze({
        title: prepareSummaryField(
            source.title,
            AI_INPUT_LIMITS.postTitleMaxChars,
        ),

        content: prepareSummaryField(
            source.content,
            AI_INPUT_LIMITS.postContentMaxChars,
        ),
    });
}