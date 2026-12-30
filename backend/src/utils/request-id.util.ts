import { randomUUID } from "node:crypto";

export const REQUEST_ID_HEADER = "X-Request-ID";

export function generateRequestId(): string {
    return randomUUID();
}

const UUID_V4_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function isValidRequestId(
    value: unknown,
): value is string {
    return (
        typeof value === "string" &&
        value.length === 36 &&
        UUID_V4_PATTERN.test(value)
    );
}

export function resolveRequestId(
    _externalRequestId?: unknown,
): string {
    // External request IDs are never trusted.
    return generateRequestId();
}
