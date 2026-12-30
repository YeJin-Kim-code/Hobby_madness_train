import type { Response } from "express";

import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";

import type {
    RateLimitResult,
} from "../services/rate-limit.service";

export function enforceRateLimitResult(
    res: Response,
    result: RateLimitResult,
): void {
    if (result.allowed) {
        return;
    }

    const retryAfter = result.retryAfterSeconds;

    if (
        !Number.isSafeInteger(retryAfter) ||
        retryAfter < 1 ||
        retryAfter > 86400
    ) {
        throw createRateLimitUnavailableError();
    }

    res.setHeader("Retry-After", String(retryAfter));
    res.setHeader("Cache-Control", "no-store");

    throw new AppError(
        429,
        ErrorCode.RATE_LIMIT_EXCEEDED,
        "Too many requests. Please try again later.",
    );
}

export function createRateLimitUnavailableError(): AppError {
    return new AppError(
        503,
        ErrorCode.SERVICE_UNAVAILABLE,
        "Service temporarily unavailable.",
    );
}
