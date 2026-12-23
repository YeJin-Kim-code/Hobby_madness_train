import {
    AI_CACHE_TTL_MS,
} from "../config/ai-execution-policy.config";

import type {
    AiOperation,
} from "./ai-provider.types";

export interface AiCacheMetadata {
    readonly sourceHash: string | null;
    readonly cacheHash: string | null;
    readonly model: string | null;
    readonly generatedAt: Date | null;
    readonly expiresAt: Date | null;
    readonly sourceRevision?: string | null;
}

interface AiCacheExpectationBase {
    readonly sourceHash: string;
    readonly cacheHash: string;
    readonly model: string;
}

export type AiCacheExpectation =
    | (
        AiCacheExpectationBase & {
            readonly operation: "POST_SUMMARY";
        }
    )
    | (
        AiCacheExpectationBase & {
            readonly operation: "HOBBY_ANALYSIS";
            readonly sourceRevision: string;
        }
    );

export type AiCacheInvalidReason =
    | "MISSING_METADATA"
    | "INVALID_METADATA"
    | "SOURCE_CHANGED"
    | "MODEL_CHANGED"
    | "POLICY_CHANGED"
    | "REVISION_CHANGED"
    | "EXPIRED"
    | "INVALID_TIME_RANGE";

export type AiCacheDecision =
    | {
        readonly valid: true;
    }
    | {
        readonly valid: false;
        readonly reason: AiCacheInvalidReason;
    };

const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const REVISION_PATTERN = /^(0|[1-9]\d{0,19})$/;
const MAX_REVISION = 18_446_744_073_709_551_615n;

function isValidRevision(
    value: unknown,
): value is string {
    return (
        typeof value === "string" &&
        REVISION_PATTERN.test(value) &&
        BigInt(value) <= MAX_REVISION
    );
}

function isValidDate(
    value: unknown,
): value is Date {
    return (
        value instanceof Date &&
        Number.isFinite(value.getTime())
    );
}

function isValidHash(
    value: unknown,
): value is string {
    return (
        typeof value === "string" &&
        SHA256_PATTERN.test(value)
    );
}

function isValidModel(
    value: unknown,
): value is string {
    return (
        typeof value === "string" &&
        value.length <= 100 &&
        value.trim().length > 0
    );
}

function invalid(
    reason: AiCacheInvalidReason,
): AiCacheDecision {
    return {
        valid: false,
        reason,
    };
}

function validateOperation(
    operation: AiOperation,
): void {
    if (
        operation !== "POST_SUMMARY" &&
        operation !== "HOBBY_ANALYSIS"
    ) {
        throw new RangeError(
            "Invalid AI cache operation.",
        );
    }
}

export function calculateAiCacheExpiry(
    operation: AiOperation,
    generatedAt: Date,
): Date {
    validateOperation(operation);

    if (!isValidDate(generatedAt)) {
        throw new RangeError(
            "Invalid AI cache generation date.",
        );
    }

    const expiresAt = new Date(
        generatedAt.getTime() +
        AI_CACHE_TTL_MS[operation],
    );

    if (!isValidDate(expiresAt)) {
        throw new RangeError(
            "Invalid AI cache expiration date.",
        );
    }

    return expiresAt;
}

export function evaluateAiCache(
    metadata: AiCacheMetadata | null | undefined,
    expected: AiCacheExpectation,
    now: Date,
): AiCacheDecision {
    validateOperation(expected.operation);

    if (!isValidDate(now)) {
        throw new RangeError(
            "Invalid AI cache evaluation date.",
        );
    }

    if (
        !isValidHash(expected.sourceHash) ||
        !isValidHash(expected.cacheHash) ||
        !isValidModel(expected.model)
    ) {
        throw new Error(
            "Invalid AI cache expectation.",
        );
    }

    if (
        expected.operation === "HOBBY_ANALYSIS" &&
        !isValidRevision(expected.sourceRevision)
    ) {
        throw new Error(
            "Invalid expected AI source revision.",
        );
    }

    if (
        !metadata ||
        metadata.sourceHash == null ||
        metadata.cacheHash == null ||
        metadata.model == null ||
        metadata.generatedAt == null ||
        metadata.expiresAt == null
    ) {
        return invalid("MISSING_METADATA");
    }

    if (
        !isValidHash(metadata.sourceHash) ||
        !isValidHash(metadata.cacheHash) ||
        !isValidModel(metadata.model) ||
        !isValidDate(metadata.generatedAt) ||
        !isValidDate(metadata.expiresAt)
    ) {
        return invalid("INVALID_METADATA");
    }

    if (
        metadata.sourceHash !== expected.sourceHash
    ) {
        return invalid("SOURCE_CHANGED");
    }

    if (metadata.model !== expected.model) {
        return invalid("MODEL_CHANGED");
    }

    if (
        metadata.cacheHash !== expected.cacheHash
    ) {
        return invalid("POLICY_CHANGED");
    }

    if (expected.operation === "HOBBY_ANALYSIS") {
        if (metadata.sourceRevision == null) {
            return invalid("MISSING_METADATA");
        }

        if (!isValidRevision(metadata.sourceRevision)) {
            return invalid("INVALID_METADATA");
        }

        if (
            metadata.sourceRevision !==
            expected.sourceRevision
        ) {
            return invalid("REVISION_CHANGED");
        }
    }

    const generatedMs =
        metadata.generatedAt.getTime();

    const expiresMs =
        metadata.expiresAt.getTime();

    const nowMs = now.getTime();

    if (
        generatedMs > nowMs ||
        expiresMs <= generatedMs ||
        expiresMs - generatedMs >
            AI_CACHE_TTL_MS[expected.operation]
    ) {
        return invalid("INVALID_TIME_RANGE");
    }

    if (expiresMs <= nowMs) {
        return invalid("EXPIRED");
    }

    return {
        valid: true,
    };
}