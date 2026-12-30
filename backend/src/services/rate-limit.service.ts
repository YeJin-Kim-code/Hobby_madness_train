import type { EntityManager } from "typeorm";

import type {
    RateLimitPolicy,
    RateLimitScope,
} from "../config/rate-limit.config";

export interface RateLimitResult {
    readonly allowed: boolean;
    readonly limit: number;
    readonly count: number;
    readonly remaining: number;
    readonly windowStart: number;
    readonly resetAt: number;
    readonly retryAfterSeconds: number;
}

const validScopes: ReadonlySet<string> = new Set([
    "LOGIN",
    "SIGNUP",
    "REFRESH",
    "PUBLIC",
    "AUTHENTICATED",
]);

function validateInput(
    scope: RateLimitScope,
    subjectHash: string,
    policy: RateLimitPolicy,
): void {
    if (!validScopes.has(scope)) {
        throw new Error("Invalid rate limit scope");
    }

    if (!/^[a-f0-9]{64}$/.test(subjectHash)) {
        throw new Error("Invalid rate limit subject");
    }

    if (
        !Number.isSafeInteger(policy.maxRequests) ||
        policy.maxRequests < 1 ||
        policy.maxRequests > 10000 ||
        !Number.isSafeInteger(policy.windowSeconds) ||
        policy.windowSeconds < 1 ||
        policy.windowSeconds > 86400
    ) {
        throw new Error("Invalid rate limit policy");
    }
}

export async function consumeRateLimit(
    manager: EntityManager,
    scope: RateLimitScope,
    subjectHash: string,
    policy: RateLimitPolicy,
): Promise<RateLimitResult> {
    validateInput(scope, subjectHash, policy);

    if (manager.queryRunner?.isTransactionActive) {
        throw new Error(
            "Rate limit requires an independent transaction",
        );
    }

    const maxRequests = policy.maxRequests;
    const windowSeconds = policy.windowSeconds;

    return manager.transaction(
        "READ COMMITTED",
        async transaction => {
            const clock = await transaction.query(
                "SELECT FLOOR(UNIX_TIMESTAMP()) AS nowSeconds",
            );

            const now = Number(clock[0]?.nowSeconds);

            if (!Number.isSafeInteger(now) || now <= 0) {
                throw new Error("Invalid database clock");
            }

            const windowStart =
                Math.floor(now / windowSeconds) *
                windowSeconds;

            const resetAt = windowStart + windowSeconds;

            const expiresAt = new Date(resetAt * 1000)
                .toISOString()
                .slice(0, 23)
                .replace("T", " ");

            await transaction.query(
                [
                    "INSERT INTO rate_limit_counters",
                    "(scope, subject_hash, window_start,",
                    "request_count, expires_at)",
                    "VALUES (?, ?, ?, 1, ?)",
                    "ON DUPLICATE KEY UPDATE",
                    "request_count = LEAST(request_count + 1, ?)",
                    ", expires_at = GREATEST(expires_at, ?)",
                ].join(" "),
                [
                    scope,
                    subjectHash,
                    windowStart,
                    expiresAt,
                    maxRequests + 1,
                    expiresAt,
                ],
            );

            const rows = await transaction.query(
                [
                    "SELECT request_count AS requestCount",
                    "FROM rate_limit_counters",
                    "WHERE scope = ?",
                    "AND subject_hash = ?",
                    "AND window_start = ?",
                    "FOR UPDATE",
                ].join(" "),
                [scope, subjectHash, windowStart],
            );

            const count = Number(rows[0]?.requestCount);

            if (
                rows.length !== 1 ||
                !Number.isSafeInteger(count) ||
                count < 1 ||
                count > maxRequests + 1
            ) {
                throw new Error("Invalid rate limit counter");
            }

            const allowed = count <= maxRequests;

            return Object.freeze({
                allowed,
                limit: maxRequests,
                count,
                remaining: Math.max(0, maxRequests - count),
                windowStart,
                resetAt,
                retryAfterSeconds: allowed
                    ? 0
                    : Math.max(1, resetAt - now),
            });
        },
    );
}
