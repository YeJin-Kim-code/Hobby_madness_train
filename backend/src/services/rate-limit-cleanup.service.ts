import type { EntityManager } from "typeorm";

import {
    parseRateLimitConfig,
} from "../config/rate-limit.config";

import type {
    RateLimitConfig,
} from "../config/rate-limit.config";

import { logger } from "../utils/logger";

export interface RateLimitCleanupHandle {
    runOnce(): Promise<number>;
    stop(): Promise<void>;
}

export async function cleanupExpiredRateLimits(
    manager: EntityManager,
    batchSize: number,
): Promise<number> {
    if (
        !Number.isSafeInteger(batchSize) ||
        batchSize < 1 ||
        batchSize > 10000
    ) {
        throw new Error("Invalid cleanup batch size");
    }

    const result = await manager.query(
        [
            "DELETE FROM rate_limit_counters",
            "WHERE expires_at <= UTC_TIMESTAMP(3)",
            "ORDER BY expires_at ASC",
            "LIMIT ?",
        ].join(" "),
        [batchSize],
    );

    const deleted = Number(result?.affectedRows);

    if (
        !Number.isSafeInteger(deleted) ||
        deleted < 0 ||
        deleted > batchSize
    ) {
        throw new Error("Invalid cleanup result");
    }

    return deleted;
}

export function startRateLimitCleanup(
    manager: EntityManager,
    config: RateLimitConfig = parseRateLimitConfig(),
): RateLimitCleanupHandle {
    let stopped = false;
    let running: Promise<number> | undefined;

    function runOnce(): Promise<number> {
        if (stopped) {
            return Promise.resolve(0);
        }

        if (running) {
            return running;
        }

        running = Promise.resolve()
            .then(() =>
                cleanupExpiredRateLimits(
                    manager,
                    config.cleanupBatchSize,
                ),
            )
            .then(deleted => {
                if (deleted > 0) {
                    logger.info(
                        {
                            event: "rate_limit.cleanup.completed",
                            deleted,
                        },
                        "Expired rate limit counters removed",
                    );
                }

                return deleted;
            })
            .catch(() => {
                logger.error(
                    {
                        event: "rate_limit.cleanup.failed",
                    },
                    "Rate limit cleanup failed",
                );

                return 0;
            })
            .finally(() => {
                running = undefined;
            });

        return running;
    }

    const timer = setInterval(() => {
        void runOnce();
    }, config.cleanupIntervalMs);

    timer.unref();

    return {
        runOnce,

        async stop(): Promise<void> {
            stopped = true;
            clearInterval(timer);

            if (running) {
                await running;
            }
        },
    };
}
