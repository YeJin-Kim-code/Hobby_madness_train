import type { AiOperation } from "../services/ai-provider.types";

export const AI_DAILY_LIMITS = Object.freeze({
    POST_SUMMARY: 20,
    HOBBY_ANALYSIS: 5,
} as const satisfies Record<AiOperation, number>);

export const AI_GLOBAL_DAILY_LIMIT = 500;

export const AI_CONCURRENCY_LIMITS = Object.freeze({
    perUser: 1,
    perInstance: 5,
} as const);

export const AI_CACHE_TTL_MS = Object.freeze({
    POST_SUMMARY: 7 * 24 * 60 * 60 * 1000,
    HOBBY_ANALYSIS: 24 * 60 * 60 * 1000,
} as const satisfies Record<AiOperation, number>);

export const AI_USAGE_TIME_ZONE = "Asia/Seoul";

export const AI_REQUEST_LOCK_POLICY = Object.freeze({
    leaseDurationMs: 120_000,
} as const);

export const AI_EXECUTION_POLICY = Object.freeze({
    dailyLimits: AI_DAILY_LIMITS,
    globalDailyLimit: AI_GLOBAL_DAILY_LIMIT,
    concurrencyLimits: AI_CONCURRENCY_LIMITS,
    cacheTtlMs: AI_CACHE_TTL_MS,
    usageTimeZone: AI_USAGE_TIME_ZONE,
    requestLock: AI_REQUEST_LOCK_POLICY,
} as const);