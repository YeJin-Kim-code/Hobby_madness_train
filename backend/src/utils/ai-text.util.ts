export function normalizeAiText(
    value: string,
): string {
    return value
        .replace(/\r\n?/g, "\n")
        .replace(
            /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g,
            "",
        )
        .trim();
}

export function countAiCharacters(
    value: string,
): number {
    let count = 0;

    for (const character of value) {
        void character;
        count++;
    }

    return count;
}

export function truncateAiText(
    value: string,
    maxChars: number,
): string {
    if (
        !Number.isSafeInteger(maxChars) ||
        maxChars < 0
    ) {
        throw new RangeError(
            "Invalid AI text character limit.",
        );
    }

    if (maxChars === 0) {
        return "";
    }

    const characters: string[] = [];

    for (const character of value) {
        if (characters.length >= maxChars) {
            break;
        }

        characters.push(character);
    }

    return characters.join("");
}

export function prepareAiText(
    value: string,
    maxChars: number,
): string {
    return truncateAiText(
        normalizeAiText(value),
        maxChars,
    ).trimEnd();
}