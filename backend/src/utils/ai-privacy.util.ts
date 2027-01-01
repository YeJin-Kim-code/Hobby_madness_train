const EMAIL_PATTERN =
    /[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+(?:@[A-Z0-9-]+(?:\.[A-Z0-9-]+)+)?/gi;

const IDENTIFIER_PATTERN =
    /(?<!\d)\d{6}[- ]?[1-8]\d{6}(?!\d)/g;

const PHONE_PATTERN =
    /(?<!\d)(?:\+82[-.\s]?(?:\(0\)[-.\s]?)?|0)(?:1[016789]|2|[3-6][1-5]|70|80)[-.\s]?\d{3,4}[-.\s]?\d{4}(?!\d)/g;

export function maskAiPersonalInformation(
    value: string,
): string {
    return value
        .replace(EMAIL_PATTERN, (match) => match.includes("@") ? "[EMAIL]" : match)
        .replace(IDENTIFIER_PATTERN, "[IDENTIFIER]")
        .replace(PHONE_PATTERN, "[PHONE]");
}