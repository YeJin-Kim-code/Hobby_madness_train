import {
    AI_HOBBY_TYPES,
    type AiHobbyType,
    type HobbyAnalysisResponse,
} from "./aiTypes";

export class AiResponseValidationError extends Error {
    readonly code = "AI_RESPONSE_FORMAT_INVALID";

    constructor() {
        super("Invalid AI response.");
        this.name = "AiResponseValidationError";
    }
}

function invalid(): never {
    throw new AiResponseValidationError();
}

function isObject(
    value: unknown,
): value is Record<string, unknown> {
    return (
        typeof value === "object" &&
        value !== null &&
        !Array.isArray(value)
    );
}

function isCount(
    value: unknown,
): value is number {
    return (
        typeof value === "number" &&
        Number.isSafeInteger(value) &&
        value >= 0
    );
}

function isHobbyType(
    value: unknown,
): value is AiHobbyType {
    return (
        typeof value === "string" &&
        AI_HOBBY_TYPES.some(
            type => type === value,
        )
    );
}

function isValidText(
    value: unknown,
    maxChars: number,
): value is string {
    return (
        typeof value === "string" &&
        value.trim().length > 0 &&
        Array.from(value).length <= maxChars &&
        // eslint-disable-next-line no-control-regex -- Intentionally reject unsafe control characters in AI responses.
        !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/u.test(value)
    );
}

export function validateHobbyAnalysisResponse(
    value: unknown,
): HobbyAnalysisResponse {
    if (
        !isObject(value) ||
        typeof value.message !== "string" ||
        !isObject(value.data)
    ) {
        return invalid();
    }

    const data = value.data;

    if (
        !isHobbyType(data.type) ||
        !isValidText(data.description, 500) ||
        !isCount(data.sampledRecordCount) ||
        data.sampledRecordCount < 1 ||
        data.sampledRecordCount > 50 ||
        !isObject(data.stats)
    ) {
        return invalid();
    }

    const stats = data.stats;

    if (
        !isCount(stats.totalRecords) ||
        !isValidText(stats.mostActiveHobby, 50) ||
        !isCount(stats.thisMonthCount) ||
        stats.thisMonthCount > stats.totalRecords
    ) {
        return invalid();
    }

    return {
        message: value.message,
        data: {
            type: data.type,
            description: data.description,
            sampledRecordCount:
                data.sampledRecordCount,
            stats: {
                totalRecords:
                    stats.totalRecords,
                mostActiveHobby:
                    stats.mostActiveHobby,
                thisMonthCount:
                    stats.thisMonthCount,
            },
        },
    };
}

export function validatePostSummary(
    value: unknown,
): string {
    if (!isValidText(value, 500)) {
        return invalid();
    }

    const summary = value
        .replace(/\r\n?/g, "\n")
        .trim();

    if (
        summary.split(
            /[\n\u2028\u2029]/u,
        ).length > 3
    ) {
        return invalid();
    }

    return summary;
}