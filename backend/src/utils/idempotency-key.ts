import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";

const UUID_V4_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function validateIdempotencyKey(
    value: unknown,
): string {
    if (value === undefined) {
        throw new AppError(
            400,
            ErrorCode.IDEMPOTENCY_KEY_REQUIRED,
            "Idempotency-Key header is required.",
        );
    }

    if (
        typeof value !== "string" ||
        value.length !== 36 ||
        !UUID_V4_PATTERN.test(value)
    ) {
        throw new AppError(
            400,
            ErrorCode.IDEMPOTENCY_KEY_INVALID,
            "Idempotency-Key must be a lowercase UUID v4.",
        );
    }

    return value;
}
