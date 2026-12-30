import { z } from "zod";

const idempotencyEnvSchema = z.object({
    IDEMPOTENCY_TTL_HOURS: z.coerce
        .number()
        .int()
        .min(1)
        .max(168)
        .default(24),

    IDEMPOTENCY_LEASE_MS: z.coerce
        .number()
        .int()
        .min(1000)
        .max(600000)
        .default(60000),

    IDEMPOTENCY_MAX_RESPONSE_BYTES: z.coerce
        .number()
        .int()
        .min(1024)
        .max(1048576)
        .default(65536),

    IDEMPOTENCY_CLEANUP_INTERVAL_MS: z.coerce
        .number()
        .int()
        .min(60000)
        .max(86400000)
        .default(3600000),

    IDEMPOTENCY_CLEANUP_BATCH_SIZE: z.coerce
        .number()
        .int()
        .min(1)
        .max(10000)
        .default(1000),
});

export function parseIdempotencyConfig(
    env: NodeJS.ProcessEnv = process.env,
) {
    const parsed = idempotencyEnvSchema.parse(env);

    return Object.freeze({
        ttlHours: parsed.IDEMPOTENCY_TTL_HOURS,
        leaseMs: parsed.IDEMPOTENCY_LEASE_MS,
        maxResponseBytes:
            parsed.IDEMPOTENCY_MAX_RESPONSE_BYTES,
        cleanupIntervalMs:
            parsed.IDEMPOTENCY_CLEANUP_INTERVAL_MS,
        cleanupBatchSize:
            parsed.IDEMPOTENCY_CLEANUP_BATCH_SIZE,
    });
}

export const idempotencyConfig =
    parseIdempotencyConfig();
