import { getRequestLogger } from "../utils/request-context";
import type {
    AiOperation,
} from "./ai-provider.types";

import {
    aiConcurrencyLimiter,
    type AiConcurrencyLimiter,
} from "./ai-concurrency-limiter";

import {
    type AiDailyQuotaService,
} from "./ai-daily-quota.service";

import {
    buildAiUserLockKey,
    buildAiSummaryLockKey,
    type AiRequestLease,
    type AiRequestLockService,
} from "./ai-request-lock.service";

export type AiExecutionErrorCode =
    | "AI_BUSY"
    | "AI_REQUEST_IN_PROGRESS"
    | "AI_RATE_LIMIT_EXCEEDED"
    | "AI_LOCK_CLEANUP_FAILED";

export class AiExecutionError extends Error {
    constructor(
        readonly code: AiExecutionErrorCode,
    ) {
        super(code);
        this.name = "AiExecutionError";
    }
}

export type AiCacheLookup<T> =
    | {
        readonly hit: true;
        readonly value: T;
    }
    | {
        readonly hit: false;
    };

export interface AiExecutionContext {
    readonly leases: readonly AiRequestLease[];
    readonly usageDate: string;
}

type AiExecutionTarget =
    | {
        readonly operation: "POST_SUMMARY";
        readonly userId: number;
        readonly postId: number;
    }
    | {
        readonly operation: "HOBBY_ANALYSIS";
        readonly userId: number;
    };

export interface AiExecutionCallbacks<T> {
    readonly readCache: () =>
        Promise<AiCacheLookup<T>>;

    readonly execute: (
        context: AiExecutionContext,
    ) => Promise<T>;
}

type AiQuotaDependency =
    Pick<AiDailyQuotaService, "reserve">;

type AiLockDependency =
    Pick<
        AiRequestLockService,
        "tryAcquire" | "release"
    >;

export class AiExecutionCoordinator {
    constructor(
        private readonly quota: AiQuotaDependency,
        private readonly locks: AiLockDependency,
        private readonly limiter: AiConcurrencyLimiter =
            aiConcurrencyLimiter,
    ) {}

    async run<T>(
        target: AiExecutionTarget,
        callbacks: AiExecutionCallbacks<T>,
    ): Promise<T> {
        const operation: AiOperation =
            target.operation;

        if (
            operation !== "POST_SUMMARY" &&
            operation !== "HOBBY_ANALYSIS"
        ) {
            throw new RangeError(
                "Invalid AI execution operation.",
            );
        }

        const logEvent = (
            event: string,
            level: "info" | "warn" | "error",
            fields: Record<string, string | number> = {},
        ): void => {
            try {
                getRequestLogger()[level](
                    {
                        event,
                        operation,
                        userId: target.userId,
                        ...fields,
                    },
                    "AI execution event",
                );
            } catch {
                // Logging must not change execution behavior.
            }
        };

        const keys = [
            buildAiUserLockKey(target.userId),
        ];

        if (target.operation === "POST_SUMMARY") {
            keys.push(
                buildAiSummaryLockKey(
                    target.postId,
                ),
            );
        }

        const initialCache =
            await callbacks.readCache();

        if (initialCache.hit) {
            logEvent("ai.cache.hit", "info", {
                cacheStage: "initial",
            });
            return initialCache.value;
        }

        logEvent("ai.cache.miss", "info", {
            cacheStage: "initial",
        });

        const permit =
            this.limiter.tryAcquire();

        if (!permit) {
            logEvent("ai.concurrency.exceeded", "warn", {
                errorCode: "AI_BUSY",
            });
            throw new AiExecutionError(
                "AI_BUSY",
            );
        }

        const leases: AiRequestLease[] = [];

        let executionFailed = false;
        let cleanupFailed = false;

        try {
            for (const key of keys) {
                const lease =
                    await this.locks.tryAcquire(key);

                if (!lease) {
                    logEvent("ai.lock.conflict", "warn", {
                        errorCode: "AI_REQUEST_IN_PROGRESS",
                        lockScope:
                            leases.length === 0
                                ? "user"
                                : "post",
                    });
                    throw new AiExecutionError(
                        "AI_REQUEST_IN_PROGRESS",
                    );
                }

                leases.push(lease);
            }

            const refreshedCache =
                await callbacks.readCache();

            if (refreshedCache.hit) {
                logEvent("ai.cache.hit", "info", {
                    cacheStage: "after_lock",
                });
                return refreshedCache.value;
            }

            const reservation =
                await this.quota.reserve(
                    target.userId,
                    operation,
                );

            if (!reservation.reserved) {
                logEvent("ai.quota.exceeded", "warn", {
                    errorCode: "AI_RATE_LIMIT_EXCEEDED",
                });
                throw new AiExecutionError(
                    "AI_RATE_LIMIT_EXCEEDED",
                );
            }

            logEvent("ai.quota.reserved", "info");

            const context: AiExecutionContext =
                Object.freeze({
                    leases: Object.freeze(
                        [...leases],
                    ),
                    usageDate:
                        reservation.usageDate,
                });

            return await callbacks.execute(
                context,
            );
        } catch (error) {
            executionFailed = true;

            throw error;
        } finally {
            try {
                for (
                    let i = leases.length - 1;
                    i >= 0;
                    i--
                ) {
                    const lease = leases[i];

                    if (!lease) {
                        continue;
                    }

                    try {
                        await this.locks.release(
                            lease,
                        );
                    } catch {
                        cleanupFailed = true;

                        logEvent("ai.lock.release_failed", "error", {
                            errorCode: "AI_LOCK_CLEANUP_FAILED",
                            lockScope: i === 0 ? "user" : "post",
                        });
                    }
                }
            } finally {
                permit.release();
            }

            if (
                cleanupFailed &&
                !executionFailed
            ) {
                throw new AiExecutionError(
                    "AI_LOCK_CLEANUP_FAILED",
                );
            }
        }
    }
}