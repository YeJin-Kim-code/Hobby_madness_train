import type { Request } from "express";

import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";
import { validateIdempotencyKey } from "./idempotency-key";

export function readIdempotencyKey(
    req: Pick<Request, "rawHeaders" | "headers">,
): string {
    let count = 0;

    for (let i = 0; i < req.rawHeaders.length; i += 2) {
        if (
            req.rawHeaders[i]?.toLowerCase() ===
            "idempotency-key"
        ) {
            count++;
        }
    }

    if (count > 1) {
        throw new AppError(
            400,
            ErrorCode.IDEMPOTENCY_KEY_INVALID,
            "Duplicate Idempotency-Key headers.",
        );
    }

    return validateIdempotencyKey(
        req.headers["idempotency-key"],
    );
}
