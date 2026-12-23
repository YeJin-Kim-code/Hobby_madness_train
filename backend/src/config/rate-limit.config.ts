import { z } from "zod";

const integerSetting = (
    defaultValue: number,
    minimum: number,
    maximum: number,
) =>
    z.string()
        .regex(/^[0-9]+$/)
        .transform(Number)
        .pipe(z.number().int().min(minimum).max(maximum))
        .default(defaultValue);

const rateLimitEnvironmentSchema = z.object({
    RATE_LIMIT_LOGIN_MAX: integerSetting(10, 1, 10000),
    RATE_LIMIT_LOGIN_WINDOW_SECONDS:
        integerSetting(900, 1, 86400),

    RATE_LIMIT_SIGNUP_MAX: integerSetting(5, 1, 10000),
    RATE_LIMIT_SIGNUP_WINDOW_SECONDS:
        integerSetting(3600, 1, 86400),

    RATE_LIMIT_REFRESH_MAX: integerSetting(30, 1, 10000),
    RATE_LIMIT_REFRESH_WINDOW_SECONDS:
        integerSetting(60, 1, 86400),

    RATE_LIMIT_PUBLIC_MAX: integerSetting(60, 1, 10000),
    RATE_LIMIT_PUBLIC_WINDOW_SECONDS:
        integerSetting(60, 1, 86400),

    RATE_LIMIT_AUTHENTICATED_MAX:
        integerSetting(120, 1, 10000),
    RATE_LIMIT_AUTHENTICATED_WINDOW_SECONDS:
        integerSetting(60, 1, 86400),

    RATE_LIMIT_CLEANUP_INTERVAL_MS:
        integerSetting(300000, 60000, 3600000),

    RATE_LIMIT_CLEANUP_BATCH_SIZE:
        integerSetting(1000, 1, 10000),
});

export type RateLimitScope =
    | "LOGIN"
    | "SIGNUP"
    | "REFRESH"
    | "PUBLIC"
    | "AUTHENTICATED";

export interface RateLimitPolicy {
    readonly maxRequests: number;
    readonly windowSeconds: number;
}

export interface RateLimitConfig {
    readonly policies: Readonly<
        Record<RateLimitScope, RateLimitPolicy>
    >;
    readonly cleanupIntervalMs: number;
    readonly cleanupBatchSize: number;
}

function policy(
    maxRequests: number,
    windowSeconds: number,
): RateLimitPolicy {
    return Object.freeze({
        maxRequests,
        windowSeconds,
    });
}

export function parseRateLimitConfig(
    env: NodeJS.ProcessEnv = process.env,
): RateLimitConfig {
    const result = rateLimitEnvironmentSchema.safeParse(env);

    if (!result.success) {
        const fields = [...new Set(
            result.error.issues.map(
                issue => issue.path.map(String).join(".")
            ),
        )];

        throw new Error(
            "Invalid rate limit configuration: " +
            fields.join(", "),
        );
    }

    const data = result.data;

    return Object.freeze({
        policies: Object.freeze({
            LOGIN: policy(
                data.RATE_LIMIT_LOGIN_MAX,
                data.RATE_LIMIT_LOGIN_WINDOW_SECONDS,
            ),
            SIGNUP: policy(
                data.RATE_LIMIT_SIGNUP_MAX,
                data.RATE_LIMIT_SIGNUP_WINDOW_SECONDS,
            ),
            REFRESH: policy(
                data.RATE_LIMIT_REFRESH_MAX,
                data.RATE_LIMIT_REFRESH_WINDOW_SECONDS,
            ),
            PUBLIC: policy(
                data.RATE_LIMIT_PUBLIC_MAX,
                data.RATE_LIMIT_PUBLIC_WINDOW_SECONDS,
            ),
            AUTHENTICATED: policy(
                data.RATE_LIMIT_AUTHENTICATED_MAX,
                data.RATE_LIMIT_AUTHENTICATED_WINDOW_SECONDS,
            ),
        }),
        cleanupIntervalMs:
            data.RATE_LIMIT_CLEANUP_INTERVAL_MS,
        cleanupBatchSize:
            data.RATE_LIMIT_CLEANUP_BATCH_SIZE,
    });
}
