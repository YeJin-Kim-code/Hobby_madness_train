import {
    AI_INPUT_LIMITS,
} from "../config/ai-policy.config";

import {
    normalizeAiText,
    truncateAiText,
    countAiCharacters,
} from "../utils/ai-text.util";

import {
    maskAiPersonalInformation,
} from "../utils/ai-privacy.util";

export interface AiAnalysisRecordSource {
    readonly hobby: {
        readonly name: string;
    };

    readonly title: string;
    readonly content: string;
    readonly goalAchieved: boolean;
}

export interface AiAnalysisRecordInput {
    readonly hobbyName: string;
    readonly title: string;
    readonly content: string;
    readonly goalAchieved: boolean;
}

export interface AiAnalysisInput {
    readonly records: readonly AiAnalysisRecordInput[];
    readonly sampledRecordCount: number;
    readonly serializedRecords: string;
}

function prepareAnalysisField(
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

/**
 * Records must be supplied in newest-first order.
 * Only explicitly allowed fields are extracted.
 */
export function buildAiAnalysisInput(
    sources: readonly AiAnalysisRecordSource[],
): AiAnalysisInput {
    const records: AiAnalysisRecordInput[] = [];

    const candidates = sources.slice(
        0,
        AI_INPUT_LIMITS.hobbyRecordMaxCount,
    );

    let serializedRecords = "[]";

    for (const source of candidates) {
        const record: AiAnalysisRecordInput =
            Object.freeze({
                hobbyName: prepareAnalysisField(
                    source.hobby.name,
                    AI_INPUT_LIMITS.hobbyNameMaxChars,
                ),

                title: prepareAnalysisField(
                    source.title,
                    AI_INPUT_LIMITS.hobbyRecordTitleMaxChars,
                ),

                content: prepareAnalysisField(
                    source.content,
                    AI_INPUT_LIMITS.hobbyRecordContentMaxChars,
                ),

                goalAchieved: source.goalAchieved,
            });

        const candidateRecords = [
            ...records,
            record,
        ];

        const candidateJson =
            JSON.stringify(candidateRecords);

        if (
            countAiCharacters(candidateJson) >
            AI_INPUT_LIMITS.totalUserInputMaxChars
        ) {
            break;
        }

        records.push(record);

        serializedRecords = candidateJson;
    }

    return Object.freeze({
        records: Object.freeze(records),
        sampledRecordCount: records.length,
        serializedRecords,
    });
}