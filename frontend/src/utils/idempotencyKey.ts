const UUID_V4_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function isValidIdempotencyKey(
    value: unknown,
): value is string {
    return (
        typeof value === "string" &&
        value.length === 36 &&
        UUID_V4_PATTERN.test(value)
    );
}

export function createIdempotencyKey(): string {
    const crypto = globalThis.crypto;

    if (!crypto) {
        throw new Error(
            "Secure random generation is unavailable.",
        );
    }

    if (typeof crypto.randomUUID === "function") {
        const key = crypto.randomUUID();

        if (!isValidIdempotencyKey(key)) {
            throw new Error(
                "Invalid generated idempotency key.",
            );
        }

        return key;
    }

    if (typeof crypto.getRandomValues !== "function") {
        throw new Error(
            "Secure random generation is unavailable.",
        );
    }

    const bytes = crypto.getRandomValues(
        new Uint8Array(16),
    );

    bytes[6] = (bytes[6]! & 0x0f) | 0x40;
    bytes[8] = (bytes[8]! & 0x3f) | 0x80;

    const hex = Array.from(
        bytes,
        byte => byte.toString(16).padStart(2, "0"),
    ).join("");

    const key = [
        hex.slice(0, 8),
        hex.slice(8, 12),
        hex.slice(12, 16),
        hex.slice(16, 20),
        hex.slice(20),
    ].join("-");

    if (!isValidIdempotencyKey(key)) {
        throw new Error(
            "Invalid generated idempotency key.",
        );
    }

    return key;
}
