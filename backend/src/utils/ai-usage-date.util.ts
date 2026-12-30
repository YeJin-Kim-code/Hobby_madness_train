import {
    AI_USAGE_TIME_ZONE,
} from "../config/ai-execution-policy.config";

const usageDateFormatter = new Intl.DateTimeFormat(
    "en-CA",
    {
        timeZone: AI_USAGE_TIME_ZONE,
        calendar: "gregory",
        numberingSystem: "latn",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    },
);

export function getAiUsageDate(
    now: Date = new Date(),
): string {
    if (!Number.isFinite(now.getTime())) {
        throw new RangeError("Invalid AI usage date.");
    }

    const parts = usageDateFormatter.formatToParts(now);

    const year = parts.find(
        (part) => part.type === "year",
    )?.value;

    const month = parts.find(
        (part) => part.type === "month",
    )?.value;

    const day = parts.find(
        (part) => part.type === "day",
    )?.value;

    if (
        !year ||
        !month ||
        !day ||
        !/^\d{4}$/.test(year) ||
        !/^\d{2}$/.test(month) ||
        !/^\d{2}$/.test(day)
    ) {
        throw new Error(
            "Failed to calculate AI usage date.",
        );
    }

    return `${year}-${month}-${day}`;
}