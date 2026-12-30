import { AppError } from "../errors/AppError";
import { ErrorCode } from "../errors/ErrorCode";

export const IdempotencyApiScope = Object.freeze({
    HOBBY_RECORD_CREATE: "HOBBY_RECORD_CREATE",
    HOBBY_RECORD_UPDATE: "HOBBY_RECORD_UPDATE",
    HOBBY_RECORD_DELETE: "HOBBY_RECORD_DELETE",

    POST_CREATE: "POST_CREATE",
    POST_UPDATE: "POST_UPDATE",
    POST_DELETE: "POST_DELETE",

    COMMENT_CREATE: "COMMENT_CREATE",
    COMMENT_UPDATE: "COMMENT_UPDATE",
    COMMENT_DELETE: "COMMENT_DELETE",
} as const);

export type IdempotencyApiScope =
    (typeof IdempotencyApiScope)[
        keyof typeof IdempotencyApiScope
    ];

export interface IdempotencyScope {
    readonly userId: number;
    readonly apiScope: IdempotencyApiScope;
}

const allowedScopes: ReadonlySet<string> =
    new Set(Object.values(IdempotencyApiScope));

export function createIdempotencyScope(
    userId: unknown,
    apiScope: unknown,
): Readonly<IdempotencyScope> {
    if (
        typeof userId !== "number" ||
        !Number.isSafeInteger(userId) ||
        userId <= 0 ||
        userId > 2147483647
    ) {
        throw new AppError(
            401,
            ErrorCode.UNAUTHORIZED,
            "Authenticated user is required.",
        );
    }

    if (
        typeof apiScope !== "string" ||
        !allowedScopes.has(apiScope)
    ) {
        throw new AppError(
            500,
            ErrorCode.INTERNAL_SERVER_ERROR,
            "Invalid idempotency API scope.",
        );
    }

    return Object.freeze({
        userId,
        apiScope: apiScope as IdempotencyApiScope,
    });
}
